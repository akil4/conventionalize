import * as vscode from 'vscode';
import {
  parseGitDiff,
  classifyDiff,
  applyDefaultScope,
  generateCommitResult,
  parseRawLLMResponse,
  formatFullCommitMessage,
  ConfigOptions,
  CommitGenerationResult,
  ParsedDiff,
} from '@conventionalize/core/pure';
import { getGitAPI, getActiveRepository } from './git-provider.js';

type ProviderKind = 'heuristic' | 'vscode-lm' | 'gemini' | 'openai';

const SECRET_KEYS = {
  gemini: 'conventionalize.geminiApiKey',
  openai: 'conventionalize.openaiApiKey',
} as const;

export function activate(context: vscode.ExtensionContext) {
  const outputChannel = vscode.window.createOutputChannel('Conventionalize');

  const generateCmd = vscode.commands.registerCommand(
    'conventionalize.generate',
    async (sourceControlArg?: any) => {
      await handleGenerateCommit(sourceControlArg, false, context, outputChannel);
    }
  );

  const generateAndCommitCmd = vscode.commands.registerCommand(
    'conventionalize.generateAndCommit',
    async (sourceControlArg?: any) => {
      await handleGenerateCommit(sourceControlArg, true, context, outputChannel);
    }
  );

  const setApiKeyCmd = vscode.commands.registerCommand('conventionalize.setApiKey', async () => {
    await handleSetApiKey(context.secrets);
  });

  const openSettingsCmd = vscode.commands.registerCommand('conventionalize.openSettings', () => {
    vscode.commands.executeCommand('workbench.action.openSettings', 'conventionalize');
  });

  context.subscriptions.push(
    outputChannel,
    generateCmd,
    generateAndCommitCmd,
    setApiKeyCmd,
    openSettingsCmd
  );
}

export function deactivate() {}

async function handleSetApiKey(secrets: vscode.SecretStorage): Promise<void> {
  const choice = await vscode.window.showQuickPick(
    [
      {
        label: 'Google Gemini',
        description: 'Save Gemini API key in VS Code SecretStorage',
        keyName: SECRET_KEYS.gemini,
      },
      {
        label: 'OpenAI',
        description: 'Save OpenAI API key in VS Code SecretStorage',
        keyName: SECRET_KEYS.openai,
      },
      {
        label: 'Clear Saved Keys',
        description: 'Remove saved Gemini and OpenAI API keys from SecretStorage',
        keyName: '__clear__',
      },
    ],
    { placeHolder: 'Select provider to configure API key' }
  );

  if (!choice) return;

  if (choice.keyName === '__clear__') {
    await secrets.delete(SECRET_KEYS.gemini);
    await secrets.delete(SECRET_KEYS.openai);
    vscode.window.showInformationMessage('Cleared saved Conventionalize API keys.');
    return;
  }

  const entered = await vscode.window.showInputBox({
    prompt: `Enter ${choice.label} API key (stored securely in VS Code SecretStorage)`,
    password: true,
    ignoreFocusOut: true,
  });

  if (entered === undefined) return;

  const trimmed = entered.trim();
  if (!trimmed) {
    await secrets.delete(choice.keyName);
    vscode.window.showInformationMessage(`Removed saved ${choice.label} API key.`);
    return;
  }

  await secrets.store(choice.keyName, trimmed);
  vscode.window.showInformationMessage(`Saved ${choice.label} API key securely.`);
}

async function resolveApiKey(
  provider: ProviderKind,
  context: vscode.ExtensionContext,
  vsConfig: vscode.WorkspaceConfiguration
): Promise<string | undefined> {
  if (provider !== 'gemini' && provider !== 'openai') {
    return undefined;
  }

  const secretKey = SECRET_KEYS[provider];
  const stored = (await context.secrets?.get(secretKey))?.trim();
  if (stored) {
    return stored;
  }

  const legacyConfigKey = provider === 'gemini' ? 'geminiApiKey' : 'openaiApiKey';
  return vsConfig.get<string>(legacyConfigKey)?.trim() || undefined;
}

async function handleGenerateCommit(
  sourceControlArg: any,
  shouldCommitImmediately: boolean,
  context: vscode.ExtensionContext,
  outputChannel: vscode.OutputChannel
) {
  const git = await getGitAPI();
  if (!git) {
    vscode.window.showErrorMessage('VS Code Git extension is not active or available.');
    return;
  }

  const repo = await getActiveRepository(git, sourceControlArg);
  if (!repo) {
    vscode.window.showWarningMessage('No active Git repository detected in the current workspace.');
    return;
  }

  const vsConfig = vscode.workspace.getConfiguration('conventionalize');
  const provider = (vsConfig.get<ProviderKind>('provider') || 'heuristic') as ProviderKind;
  const apiKey = await resolveApiKey(provider, context, vsConfig);
  const model = vsConfig.get<string>('model');
  const ticketPrefix = vsConfig.get<string>('ticketPrefix');
  const defaultScope = vsConfig.get<string>('defaultScope');
  const includeBody = vsConfig.get<boolean>('includeBody') ?? false;
  const autoCommitConfig = vsConfig.get<boolean>('autoCommit') ?? false;
  const maxDiffChars = vsConfig.get<number>('maxDiffChars') ?? 6000;
  const willCommit = shouldCommitImmediately || autoCommitConfig;

  const stagedChanges = repo.state.indexChanges;
  let useStaged = true;

  if (!stagedChanges || stagedChanges.length === 0) {
    if (willCommit) {
      vscode.window.showWarningMessage(
        'No staged changes found. Stage changes before committing with Conventionalize.'
      );
      return;
    }

    const workingTreeChanges = repo.state.workingTreeChanges;
    if (!workingTreeChanges || workingTreeChanges.length === 0) {
      vscode.window.showInformationMessage('No changes detected in repository (staged or unstaged).');
      return;
    }

    const choice = await vscode.window.showWarningMessage(
      'No staged changes found. Would you like to generate from unstaged changes?',
      'Yes, use unstaged',
      'Cancel'
    );
    if (choice !== 'Yes, use unstaged') {
      return;
    }
    useStaged = false;
  }

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Conventionalize: Analyzing git diff...',
      cancellable: true,
    },
    async (progress, token) => {
      const abortController = new AbortController();
      const cancelSub = token.onCancellationRequested(() => abortController.abort());

      try {
        progress.report({ message: 'Reading diff patch...' });
        const rawDiff = await repo.diff(useStaged);
        if (token.isCancellationRequested) return;

        const parsedDiff = parseGitDiff(rawDiff);
        if (parsedDiff.files.length === 0) {
          const hint = useStaged
            ? 'Empty diff returned from git.'
            : 'No tracked diff found (untracked files must be staged first).';
          vscode.window.showWarningMessage(hint);
          return;
        }

        const result = await generateWithProvider(
          provider,
          parsedDiff,
          {
            provider,
            apiKey,
            model,
            ticketPrefix,
            defaultScope,
            includeBody,
            maxDiffChars,
            maxSummaryLength: 72,
            autoCopy: false,
          },
          progress,
          token,
          abortController.signal
        );

        if (token.isCancellationRequested) return;

        const formattedMessage = formatFullCommitMessage(result.commit, includeBody);
        repo.inputBox.value = formattedMessage;
        if (!willCommit) {
          try {
            await vscode.commands.executeCommand('workbench.view.scm');
          } catch {
            // Ignore if SCM view command is unavailable
          }
        }

        outputChannel.appendLine(
          `[${new Date().toISOString()}] provider=${result.providerUsed} fallback=${result.usedFallback} message="${formattedMessage.split('\n')[0]}"`
        );
        if (result.usedFallback && result.fallbackReason) {
          outputChannel.appendLine(`  fallbackReason: ${result.fallbackReason}`);
          notifyFallback(result.fallbackReason);
        }

        if (willCommit) {
          progress.report({ message: 'Committing staged changes...' });
          await repo.commit(formattedMessage);
          vscode.window.showInformationMessage(`Committed: "${formattedMessage.split('\n')[0]}"`);
        } else if (!result.usedFallback) {
          vscode.window.showInformationMessage(`Suggested: "${formattedMessage.split('\n')[0]}"`);
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError' || token.isCancellationRequested) {
          outputChannel.appendLine(`[${new Date().toISOString()}] Generation cancelled by user.`);
          return;
        }
        const message = (err as Error).message;
        outputChannel.appendLine(`[${new Date().toISOString()}] Error: ${message}`);
        vscode.window.showErrorMessage(`Conventionalize error: ${message}`);
      } finally {
        cancelSub.dispose();
      }
    }
  );
}

function notifyFallback(reason: string): void {
  if (/api key/i.test(reason)) {
    void vscode.window
      .showWarningMessage(
        `Conventionalize: ${reason} Used offline heuristic instead.`,
        'Set API Key'
      )
      .then((choice) => {
        if (choice === 'Set API Key') {
          return vscode.commands.executeCommand('conventionalize.setApiKey');
        }
        return undefined;
      });
    return;
  }

  vscode.window.showWarningMessage(
    `Conventionalize: ${reason}. Used offline heuristic instead.`
  );
}

async function generateWithProvider(
  provider: ProviderKind,
  parsedDiff: ParsedDiff,
  coreConfig: ConfigOptions,
  progress: vscode.Progress<{ message?: string }>,
  token: vscode.CancellationToken,
  signal: AbortSignal
): Promise<CommitGenerationResult> {
  if (provider === 'vscode-lm') {
    progress.report({ message: 'Querying VS Code Language Model...' });
    return generateWithVSCodeLM(
      parsedDiff,
      coreConfig.ticketPrefix,
      coreConfig.defaultScope,
      coreConfig.maxDiffChars,
      coreConfig.model,
      token
    );
  }

  progress.report({ message: `Generating message (${provider})...` });
  return generateCommitResult(parsedDiff, coreConfig, signal);
}

async function generateWithVSCodeLM(
  diff: ParsedDiff,
  ticketPrefix?: string,
  defaultScope?: string,
  maxDiffChars = 6000,
  configuredModel?: string,
  externalToken?: vscode.CancellationToken
): Promise<CommitGenerationResult> {
  const makeFallback = (reason: string): CommitGenerationResult => ({
    commit: applyDefaultScope(classifyDiff(diff, ticketPrefix), defaultScope),
    providerUsed: 'heuristic',
    usedFallback: true,
    fallbackReason: reason,
  });

  if (typeof (vscode as any).lm?.selectChatModels !== 'function') {
    return makeFallback('VS Code Language Model API is unavailable in this editor version.');
  }

  const localTokenSource = externalToken ? undefined : new vscode.CancellationTokenSource();
  const requestToken = externalToken || localTokenSource!.token;

  try {
    let models = configuredModel?.trim()
      ? await (vscode as any).lm.selectChatModels({ family: configuredModel.trim() })
      : await (vscode as any).lm.selectChatModels({ vendor: 'copilot' });

    if (!models || models.length === 0) {
      models = await (vscode as any).lm.selectChatModels();
    }

    if (!models || models.length === 0) {
      return makeFallback('No VS Code language models available (Copilot inactive or signed out).');
    }

    const selectedModel = models[0];
    const prompt =
      'You are a Git commit expert. Generate a single-line Conventional Commit header ' +
      '(type(scope): concise subject) based on this git diff:\n\n' +
      diff.rawDiff.slice(0, maxDiffChars);

    const messages = [vscode.LanguageModelChatMessage.User(prompt)];
    const response = await selectedModel.sendRequest(messages, {}, requestToken);

    let rawText = '';
    for await (const fragment of response.text) {
      rawText += fragment;
    }

    const commit = parseRawLLMResponse(rawText.trim(), diff, ticketPrefix, defaultScope);
    return {
      commit,
      providerUsed: 'vscode-lm',
      usedFallback: false,
    };
  } catch (err) {
    if (requestToken.isCancellationRequested) {
      const abortErr = new Error('Cancelled');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    return makeFallback((err as Error).message || 'VS Code Language Model request failed.');
  } finally {
    localTokenSource?.dispose();
  }
}
