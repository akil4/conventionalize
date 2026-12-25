import * as vscode from 'vscode';
import {
  parseGitDiff,
  generateCommitResult,
  formatFullCommitMessage,
  listProviderModels,
  ConfigOptions,
  CommitGenerationResult,
  ParsedDiff,
  ProviderModelsResult,
} from '@conventionalize/core/pure';
import {
  GitAPI,
  Repository,
  RepoSelectionState,
  createRepoSelectionState,
  getGitAPI,
  getActiveRepository,
  syncSelectionFromEditor,
} from './git-provider.js';
import { createStatusBarController } from './status-bar.js';
import { ProviderKind } from './panel-html.js';
import { ConventionalizeViewProvider } from './panel-provider.js';

const SECRET_KEYS = {
  claude: 'conventionalize.claudeApiKey',
  openai: 'conventionalize.openaiApiKey',
  gemini: 'conventionalize.geminiApiKey',
} as const;

function normalizeProvider(raw?: string): ProviderKind {
  const lower = (raw || '').trim().toLowerCase();
  if (lower === 'claude' || lower === 'anthropic') return 'claude';
  if (lower === 'openai' || lower === 'chatgpt') return 'openai';
  if (lower === 'gemini' || lower === 'google') return 'gemini';
  return 'heuristic';
}

export function activate(context: vscode.ExtensionContext) {
  const outputChannel = vscode.window.createOutputChannel('Conventionalize');
  const selection = createRepoSelectionState();
  const statusBar = createStatusBarController(selection);

  let activeGitApi: GitAPI | undefined;
  const repoSubscriptions = new Map<string, vscode.Disposable>();
  const modelsCache = new Map<string, { result: ProviderModelsResult; fetchedAt: number }>();
  const MODELS_CACHE_TTL_MS = 5 * 60 * 1000;

  const listModelsForProvider = async (
    provider: ProviderKind,
    forceRefresh = false
  ): Promise<ProviderModelsResult> => {
    if (provider === 'heuristic') {
      return { models: [], source: 'fallback' };
    }
    const vsConfig = vscode.workspace.getConfiguration('conventionalize');
    const apiKey = await resolveApiKey(provider, context, vsConfig);
    const cacheKey = `${provider}:${apiKey || ''}`;
    const cached = modelsCache.get(cacheKey);
    if (!forceRefresh && cached && Date.now() - cached.fetchedAt < MODELS_CACHE_TTL_MS) {
      return cached.result;
    }

    const result = await listProviderModels(provider, apiKey);

    if (!result.error) {
      modelsCache.set(cacheKey, { result, fetchedAt: Date.now() });
    } else {
      modelsCache.delete(cacheKey);
    }
    return result;
  };

  const refreshUI = (immediate = false) => {
    statusBar.refresh(activeGitApi);
    panelProvider.scheduleRefresh(immediate);
  };

  const trackRepo = (repo: Repository) => {
    const key = repo.rootUri.fsPath;
    if (repoSubscriptions.has(key) || !repo.state.onDidChange) {
      return;
    }
    const sub = repo.state.onDidChange(() => refreshUI(false));
    repoSubscriptions.set(key, sub);
  };

  const ensureGitInitialized = async (): Promise<GitAPI | undefined> => {
    const git = await getGitAPI();
    if (!git) return undefined;
    activeGitApi = git;

    for (const repo of git.repositories) {
      trackRepo(repo);
    }

    if (git.onDidOpenRepository && !repoSubscriptions.has('__git_open__')) {
      repoSubscriptions.set(
        '__git_open__',
        git.onDidOpenRepository((repo) => {
          trackRepo(repo);
          refreshUI(false);
        })
      );
    }
    if (git.onDidCloseRepository && !repoSubscriptions.has('__git_close__')) {
      repoSubscriptions.set(
        '__git_close__',
        git.onDidCloseRepository((repo) => {
          const key = repo.rootUri.fsPath;
          repoSubscriptions.get(key)?.dispose();
          repoSubscriptions.delete(key);
          if (selection.selectedRepoRoot === key) {
            selection.selectedRepoRoot = undefined;
          }
          refreshUI(false);
        })
      );
    }
    return git;
  };

  const panelProvider = new ConventionalizeViewProvider({
    context,
    selection,
    outputChannel,
    getGitAPI: ensureGitInitialized,
    resolveApiKey: (provider) =>
      resolveApiKey(provider, context, vscode.workspace.getConfiguration('conventionalize')),
    listModels: listModelsForProvider,
    generateForRepo: (repo, useStaged, provider) =>
      generateDraftForRepo(repo, useStaged, provider, context, outputChannel),
    onDidCommit: () => refreshUI(true),
    onDidSwitchRepo: (git) => statusBar.refresh(git),
  });

  const panelReg = vscode.window.registerWebviewViewProvider(
    ConventionalizeViewProvider.viewType,
    panelProvider,
    { webviewOptions: { retainContextWhenHidden: false } }
  );

  const generateCmd = vscode.commands.registerCommand(
    'conventionalize.generate',
    async (sourceControlArg?: any) => {
      await handleGenerateCommit(
        sourceControlArg,
        false,
        context,
        outputChannel,
        selection,
        ensureGitInitialized,
        panelProvider,
        () => refreshUI(true)
      );
    }
  );

  const generateAndCommitCmd = vscode.commands.registerCommand(
    'conventionalize.generateAndCommit',
    async (sourceControlArg?: any) => {
      await handleGenerateCommit(
        sourceControlArg,
        true,
        context,
        outputChannel,
        selection,
        ensureGitInitialized,
        panelProvider,
        () => refreshUI(true)
      );
    }
  );

  const setApiKeyCmd = vscode.commands.registerCommand(
    'conventionalize.setApiKey',
    async (providerArg?: ProviderKind) => {
      await handleSetApiKey(context.secrets, providerArg);
      modelsCache.clear();
      refreshUI(true);
    }
  );

  const openSettingsCmd = vscode.commands.registerCommand('conventionalize.openSettings', () => {
    vscode.commands.executeCommand('workbench.action.openSettings', 'conventionalize');
  });

  const editorSub = vscode.window.onDidChangeActiveTextEditor((editor) => {
    if (activeGitApi && editor?.document?.uri) {
      syncSelectionFromEditor(activeGitApi, selection, editor.document.uri);
      refreshUI(false);
    }
  });

  const configSub = vscode.workspace.onDidChangeConfiguration(async (e) => {
    if (!e.affectsConfiguration('conventionalize')) {
      return;
    }
    const cfg = vscode.workspace.getConfiguration('conventionalize');
    const syncSettingKey = async (settingKey: string, secretKey: string) => {
      if (!e.affectsConfiguration(`conventionalize.${settingKey}`)) {
        return;
      }
      const val = normalizeSecretToken(cfg.get<string>(settingKey));
      if (val) {
        await context.secrets?.store(secretKey, val);
      } else {
        await context.secrets?.delete(secretKey);
      }
      modelsCache.clear();
    };
    await syncSettingKey('claudeApiKey', SECRET_KEYS.claude);
    await syncSettingKey('openaiApiKey', SECRET_KEYS.openai);
    await syncSettingKey('geminiApiKey', SECRET_KEYS.gemini);
    if (e.affectsConfiguration('conventionalize.provider')) {
      modelsCache.clear();
    }
    refreshUI(true);
  });

  const repoSubCleanup: vscode.Disposable = {
    dispose: () => {
      for (const sub of repoSubscriptions.values()) {
        sub.dispose();
      }
      repoSubscriptions.clear();
    },
  };

  context.subscriptions.push(
    outputChannel,
    statusBar,
    panelProvider,
    panelReg,
    generateCmd,
    generateAndCommitCmd,
    setApiKeyCmd,
    openSettingsCmd,
    editorSub,
    configSub,
    repoSubCleanup
  );

  void ensureGitInitialized().then((git) => {
    if (git) {
      syncSelectionFromEditor(git, selection);
      statusBar.refresh(git);
    }
  });
}

export function deactivate() {}

function normalizeSecretToken(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .replace(/^bearer\s+/i, '')
    .trim();
  return cleaned || undefined;
}

async function handleSetApiKey(
  secrets: vscode.SecretStorage,
  providerArg?: ProviderKind
): Promise<void> {
  let choice: { label: string; description: string; keyName: string } | undefined;

  if (providerArg === 'claude') {
    choice = {
      label: 'Claude',
      description: 'Save Claude (Anthropic) API key in VS Code SecretStorage',
      keyName: SECRET_KEYS.claude,
    };
  } else if (providerArg === 'openai') {
    choice = {
      label: 'ChatGPT',
      description: 'Save ChatGPT (OpenAI) API key in VS Code SecretStorage',
      keyName: SECRET_KEYS.openai,
    };
  } else if (providerArg === 'gemini') {
    choice = {
      label: 'Gemini',
      description: 'Save Gemini (Google AI) API key in VS Code SecretStorage',
      keyName: SECRET_KEYS.gemini,
    };
  } else {
    choice = await vscode.window.showQuickPick(
      [
        {
          label: 'Claude',
          description: 'Save Claude (Anthropic) API key in VS Code SecretStorage',
          keyName: SECRET_KEYS.claude,
        },
        {
          label: 'ChatGPT',
          description: 'Save ChatGPT (OpenAI) API key in VS Code SecretStorage',
          keyName: SECRET_KEYS.openai,
        },
        {
          label: 'Gemini',
          description: 'Save Gemini (Google AI) API key in VS Code SecretStorage',
          keyName: SECRET_KEYS.gemini,
        },
        {
          label: 'Clear Saved Keys',
          description: 'Remove saved Claude, ChatGPT, and Gemini API keys from SecretStorage',
          keyName: '__clear__',
        },
      ],
      { placeHolder: 'Select provider to configure API key' }
    );
  }

  if (!choice) return;

  if (choice.keyName === '__clear__') {
    await secrets.delete(SECRET_KEYS.claude);
    await secrets.delete(SECRET_KEYS.openai);
    await secrets.delete(SECRET_KEYS.gemini);
    vscode.window.showInformationMessage('Cleared saved Conventionalize API keys.');
    return;
  }

  const entered = await vscode.window.showInputBox({
    prompt: `Enter ${choice.label} API key (stored securely in VS Code SecretStorage)`,
    password: true,
    ignoreFocusOut: true,
  });

  if (entered === undefined) return;

  const cleaned = normalizeSecretToken(entered);
  if (!cleaned) {
    await secrets.delete(choice.keyName);
    vscode.window.showInformationMessage(`Removed saved ${choice.label} API key.`);
    return;
  }

  await secrets.store(choice.keyName, cleaned);
  vscode.window.showInformationMessage(`Saved ${choice.label} API key securely.`);
}

async function resolveApiKey(
  provider: ProviderKind,
  context: vscode.ExtensionContext,
  vsConfig: vscode.WorkspaceConfiguration
): Promise<string | undefined> {
  if (provider !== 'claude' && provider !== 'openai' && provider !== 'gemini') {
    return undefined;
  }

  const secretKey = SECRET_KEYS[provider];
  const stored = normalizeSecretToken(await context.secrets?.get(secretKey));
  if (stored) {
    return stored;
  }

  if (provider === 'claude') {
    return (
      normalizeSecretToken(vsConfig.get<string>('claudeApiKey')) ||
      normalizeSecretToken(vsConfig.get<string>('anthropicApiKey'))
    );
  }
  const configKey = provider === 'gemini' ? 'geminiApiKey' : 'openaiApiKey';
  return normalizeSecretToken(vsConfig.get<string>(configKey));
}

export async function generateDraftForRepo(
  repo: Repository,
  useStaged: boolean,
  provider: ProviderKind,
  context: vscode.ExtensionContext,
  outputChannel: vscode.OutputChannel,
  progress?: vscode.Progress<{ message?: string }>,
  token?: vscode.CancellationToken,
  signal?: AbortSignal
): Promise<{ result: CommitGenerationResult; diff: ParsedDiff }> {
  const vsConfig = vscode.workspace.getConfiguration('conventionalize');
  const apiKey = await resolveApiKey(provider, context, vsConfig);
  const model = vsConfig.get<string>('model');
  const ticketPrefix = vsConfig.get<string>('ticketPrefix');
  const defaultScope = vsConfig.get<string>('defaultScope');
  const includeBody = vsConfig.get<boolean>('includeBody') ?? false;
  const maxDiffChars = vsConfig.get<number>('maxDiffChars') ?? 6000;

  progress?.report({ message: 'Reading diff patch...' });
  const rawDiff = await repo.diff(useStaged);
  const parsedDiff = parseGitDiff(rawDiff);

  if (parsedDiff.files.length === 0) {
    const hint = useStaged
      ? 'Empty diff returned from git.'
      : 'No tracked diff found (untracked files must be staged first).';
    throw new Error(hint);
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
    signal
  );

  if (result.usedFallback && result.fallbackReason) {
    outputChannel.appendLine(`  fallbackReason: ${result.fallbackReason}`);
  }

  return { result, diff: parsedDiff };
}

async function handleGenerateCommit(
  sourceControlArg: any,
  shouldCommitImmediately: boolean,
  context: vscode.ExtensionContext,
  outputChannel: vscode.OutputChannel,
  selection: RepoSelectionState,
  ensureGit: () => Promise<GitAPI | undefined>,
  panelProvider: ConventionalizeViewProvider,
  onRefresh: () => void
) {
  const git = await ensureGit();
  if (!git) {
    vscode.window.showErrorMessage('VS Code Git extension is not active or available.');
    return;
  }

  const repo = await getActiveRepository(git, sourceControlArg, selection);
  if (!repo) {
    vscode.window.showWarningMessage('No active Git repository detected in the current workspace.');
    return;
  }

  const vsConfig = vscode.workspace.getConfiguration('conventionalize');
  const provider = normalizeProvider(vsConfig.get<string>('provider'));
  const includeBody = vsConfig.get<boolean>('includeBody') ?? false;
  const autoCommitConfig = vsConfig.get<boolean>('autoCommit') ?? false;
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
        const { result, diff } = await generateDraftForRepo(
          repo,
          useStaged,
          provider,
          context,
          outputChannel,
          progress,
          token,
          abortController.signal
        );

        if (token.isCancellationRequested) return;

        const formattedMessage = formatFullCommitMessage(result.commit, includeBody);
        repo.inputBox.value = formattedMessage;

        outputChannel.appendLine(
          `[${new Date().toISOString()}] provider=${result.providerUsed} fallback=${result.usedFallback} message="${formattedMessage.split('\n')[0]}"`
        );
        if (result.usedFallback && result.fallbackReason) {
          notifyFallback(result.fallbackReason, provider);
        }

        if (willCommit) {
          progress.report({ message: 'Committing staged changes...' });
          await repo.commit(formattedMessage);
          vscode.window.showInformationMessage(`Committed: "${formattedMessage.split('\n')[0]}"`);
          onRefresh();
        } else {
          panelProvider.syncGeneratedDraft(repo.rootUri.fsPath, diff, result, useStaged);
          onRefresh();
          try {
            await vscode.commands.executeCommand('workbench.view.scm');
          } catch {
            // Ignore if SCM view command is unavailable
          }
          if (!result.usedFallback) {
            vscode.window.showInformationMessage(`Suggested: "${formattedMessage.split('\n')[0]}"`);
          }
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError' || token.isCancellationRequested) {
          outputChannel.appendLine(`[${new Date().toISOString()}] Generation cancelled by user.`);
          return;
        }
        const message = (err as Error).message;
        outputChannel.appendLine(`[${new Date().toISOString()}] Error: ${message}`);
        if (/Empty diff|No tracked diff/.test(message)) {
          vscode.window.showWarningMessage(message);
        } else {
          vscode.window.showErrorMessage(`Conventionalize error: ${message}`);
        }
      } finally {
        cancelSub.dispose();
      }
    }
  );
}

function notifyFallback(reason: string, provider?: ProviderKind): void {
  if (/(?:api[- ]?key|x-api-key|unauthorized|authentication|\(401\)|\(403\))/i.test(reason)) {
    void vscode.window
      .showWarningMessage(
        `Conventionalize: ${reason} Used offline heuristic instead.`,
        'Set API Key'
      )
      .then((choice) => {
        if (choice === 'Set API Key') {
          return vscode.commands.executeCommand('conventionalize.setApiKey', provider);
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
  progress?: vscode.Progress<{ message?: string }>,
  _token?: vscode.CancellationToken,
  signal?: AbortSignal
): Promise<CommitGenerationResult> {
  progress?.report({ message: `Generating message (${provider})...` });
  return generateCommitResult(parsedDiff, coreConfig, signal);
}
