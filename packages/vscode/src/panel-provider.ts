import * as vscode from 'vscode';
import {
  parseGitDiff,
  classifyDiff,
  applyDefaultScope,
  formatFullCommitMessage,
  CommitMessage,
  CommitGenerationResult,
  ParsedDiff,
} from '@conventionalize/core/pure';
import {
  GitAPI,
  Repository,
  RepoSelectionState,
  resolveRepositorySilent,
  pickRepository,
  repoBasename,
} from './git-provider.js';
import {
  ProviderKind,
  PanelCommitDraft,
  PanelFileSummary,
  PanelState,
  WebviewToExtensionMessage,
  createNonce,
  renderPanelHtml,
} from './panel-html.js';

export interface PanelHostDeps {
  context: vscode.ExtensionContext;
  selection: RepoSelectionState;
  outputChannel: vscode.OutputChannel;
  getGitAPI: () => Promise<GitAPI | undefined>;
  resolveApiKey: (provider: ProviderKind) => Promise<string | undefined>;
  generateForRepo: (
    repo: Repository,
    useStaged: boolean,
    provider: ProviderKind
  ) => Promise<{ result: CommitGenerationResult; diff: ParsedDiff }>;
  onDidCommit?: (repo: Repository) => void;
  onDidSwitchRepo?: (git: GitAPI) => void;
}

interface RepoDraftState {
  commit: PanelCommitDraft;
  usedUnstaged: boolean;
  hasManualEdits: boolean;
  lastStagedCount: number;
  files: PanelFileSummary[];
  totalAdditions: number;
  totalDeletions: number;
  usedFallback: boolean;
  fallbackReason?: string;
  errorMessage?: string;
}

function emptyCommitDraft(): PanelCommitDraft {
  return {
    type: 'feat',
    scope: '',
    subject: '',
    isBreaking: false,
    breakingMessage: '',
    body: '',
  };
}

function emptyRepoDraft(stagedCount = 0): RepoDraftState {
  return {
    commit: emptyCommitDraft(),
    usedUnstaged: false,
    hasManualEdits: false,
    lastStagedCount: stagedCount,
    files: [],
    totalAdditions: 0,
    totalDeletions: 0,
    usedFallback: false,
  };
}

function toPanelCommit(commit: CommitMessage): PanelCommitDraft {
  return {
    type: commit.type,
    scope: commit.scope || '',
    subject: commit.subject,
    isBreaking: commit.isBreaking,
    breakingMessage: commit.breakingMessage || '',
    body: commit.body || '',
  };
}

function toFileSummaries(diff: ParsedDiff): PanelFileSummary[] {
  return diff.files.map((f) => ({
    filename: f.filename,
    status: f.status,
    additions: f.additions,
    deletions: f.deletions,
  }));
}

export class ConventionalizeViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'conventionalize.panel';

  private view?: vscode.WebviewView;
  private drafts = new Map<string, RepoDraftState>();
  private draftEditSeq = new Map<string, number>();
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private isGenerating = false;
  private disposables: vscode.Disposable[] = [];

  constructor(private readonly deps: PanelHostDeps) {}

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [],
    };
    const nonce = createNonce();
    webviewView.webview.html = renderPanelHtml(webviewView.webview.cspSource, nonce);

    const msgSub = webviewView.webview.onDidReceiveMessage((msg: WebviewToExtensionMessage) =>
      this.handleMessage(msg).catch((err) => {
        this.deps.outputChannel.appendLine(
          `[${new Date().toISOString()}] Panel message error: ${(err as Error).message}`
        );
      })
    );
    const disposeSub = webviewView.onDidDispose(() => {
      if (this.view === webviewView) {
        this.view = undefined;
      }
      msgSub.dispose();
    });
    this.disposables.push(msgSub, disposeSub);
  }

  public scheduleRefresh(immediate = false): Promise<void> | void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    if (immediate) {
      return this.refreshState();
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refreshState();
    }, 150);
  }

  public syncGeneratedDraft(
    repoRoot: string,
    diff: ParsedDiff,
    result: CommitGenerationResult,
    usedStaged: boolean
  ): void {
    const existing = this.drafts.get(repoRoot);
    this.drafts.set(repoRoot, {
      commit: toPanelCommit(result.commit),
      usedUnstaged: !usedStaged,
      hasManualEdits: false,
      lastStagedCount: usedStaged ? diff.changedFilesCount : existing?.lastStagedCount ?? 0,
      files: toFileSummaries(diff),
      totalAdditions: diff.totalAdditions,
      totalDeletions: diff.totalDeletions,
      usedFallback: result.usedFallback,
      fallbackReason: result.fallbackReason,
      errorMessage: undefined,
    });
    void this.refreshState();
  }

  public dispose(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];
  }

  private getOrCreateDraft(repoRoot: string, stagedCount = 0): RepoDraftState {
    let draft = this.drafts.get(repoRoot);
    if (!draft) {
      draft = emptyRepoDraft(stagedCount);
      this.drafts.set(repoRoot, draft);
    }
    return draft;
  }

  private formatDraft(commit: PanelCommitDraft, includeBody: boolean): string {
    const subject = commit.subject.trim();
    if (!subject) {
      return '';
    }
    const msg: CommitMessage = {
      type: commit.type,
      scope: commit.scope.trim() || undefined,
      isBreaking: commit.isBreaking,
      subject,
      breakingMessage: commit.isBreaking
        ? commit.breakingMessage.trim() || 'Contains breaking changes'
        : undefined,
      body: commit.body.trim() || undefined,
      formatted: '',
    };
    return formatFullCommitMessage(msg, includeBody);
  }

  private async refreshState(): Promise<void> {
    if (!this.view) {
      return;
    }

    const vsConfig = vscode.workspace.getConfiguration('conventionalize');
    const provider = (vsConfig.get<ProviderKind>('provider') || 'heuristic') as ProviderKind;
    const includeBody = vsConfig.get<boolean>('includeBody') ?? false;
    const ticketPrefix = vsConfig.get<string>('ticketPrefix');
    const defaultScope = vsConfig.get<string>('defaultScope');
    const hasApiKey = Boolean(await this.deps.resolveApiKey(provider));

    const git = await this.deps.getGitAPI();
    const repo = resolveRepositorySilent(git, this.deps.selection);
    if (!git || !repo) {
      await this.postState({
        repoName: '',
        repoRoot: '',
        hasMultipleRepos: false,
        stagedCount: 0,
        unstagedCount: 0,
        usedUnstaged: false,
        files: [],
        totalAdditions: 0,
        totalDeletions: 0,
        provider,
        hasApiKey,
        includeBody,
        isGenerating: this.isGenerating,
        usedFallback: false,
        commit: emptyCommitDraft(),
        formattedPreview: '',
      });
      return;
    }

    const repoRoot = repo.rootUri.fsPath;
    const stagedCount = repo.state.indexChanges?.length || 0;
    const unstagedCount = repo.state.workingTreeChanges?.length || 0;
    let draft = this.getOrCreateDraft(repoRoot, stagedCount);

    if (draft.lastStagedCount > 0 && stagedCount === 0) {
      draft = emptyRepoDraft(0);
      this.drafts.set(repoRoot, draft);
    }
    draft.lastStagedCount = stagedCount;

    if (stagedCount > 0) {
      draft.usedUnstaged = false;
      try {
        const rawDiff = await repo.diff(true);
        const parsedDiff = parseGitDiff(rawDiff);
        draft.files = toFileSummaries(parsedDiff);
        draft.totalAdditions = parsedDiff.totalAdditions;
        draft.totalDeletions = parsedDiff.totalDeletions;

        if (!draft.hasManualEdits && parsedDiff.files.length > 0) {
          const localClassified = applyDefaultScope(
            classifyDiff(parsedDiff, ticketPrefix),
            defaultScope
          );
          if (provider === 'heuristic') {
            draft.commit = toPanelCommit(localClassified);
            draft.usedFallback = false;
            draft.fallbackReason = undefined;
          } else {
            draft.commit.body = localClassified.body || '';
          }
        }
      } catch (err) {
        draft.errorMessage = (err as Error).message;
      }
    } else if (!draft.usedUnstaged) {
      draft.files = [];
      draft.totalAdditions = 0;
      draft.totalDeletions = 0;
    }

    await this.postState({
      repoName: repoBasename(repoRoot),
      repoRoot,
      hasMultipleRepos: git.repositories.length > 1,
      stagedCount,
      unstagedCount,
      usedUnstaged: draft.usedUnstaged,
      files: draft.files,
      totalAdditions: draft.totalAdditions,
      totalDeletions: draft.totalDeletions,
      provider,
      hasApiKey,
      includeBody,
      isGenerating: this.isGenerating,
      usedFallback: draft.usedFallback,
      fallbackReason: draft.fallbackReason,
      errorMessage: draft.errorMessage,
      commit: draft.commit,
      formattedPreview: this.formatDraft(draft.commit, includeBody),
    });
  }

  private async postState(state: PanelState): Promise<void> {
    if (!this.view) return;
    await this.view.webview.postMessage({ type: 'state', state });
  }

  private async handleMessage(msg: WebviewToExtensionMessage): Promise<void> {
    switch (msg.type) {
      case 'ready':
        await this.refreshState();
        return;

      case 'setProvider': {
        const cfg = vscode.workspace.getConfiguration('conventionalize');
        await cfg.update('provider', msg.provider, vscode.ConfigurationTarget.Global);
        await this.refreshState();
        return;
      }

      case 'setApiKey':
        await vscode.commands.executeCommand('conventionalize.setApiKey');
        await this.refreshState();
        return;

      case 'openSettings':
        await vscode.commands.executeCommand('conventionalize.openSettings');
        return;

      case 'switchRepo': {
        const git = await this.deps.getGitAPI();
        if (git) {
          await pickRepository(git, this.deps.selection);
          this.deps.onDidSwitchRepo?.(git);
          await this.refreshState();
        }
        return;
      }

      case 'resetDraft': {
        const git = await this.deps.getGitAPI();
        const repo = resolveRepositorySilent(git, this.deps.selection);
        if (repo) {
          this.drafts.delete(repo.rootUri.fsPath);
          await this.refreshState();
        }
        return;
      }

      case 'updateDraft': {
        const git = await this.deps.getGitAPI();
        const repo = resolveRepositorySilent(git, this.deps.selection);
        if (!repo) return;

        const repoRoot = repo.rootUri.fsPath;
        const stagedCount = repo.state.indexChanges?.length || 0;
        const draft = this.getOrCreateDraft(repoRoot, stagedCount);
        draft.commit = {
          type: msg.commitType,
          scope: msg.scope,
          subject: msg.subject,
          isBreaking: msg.isBreaking,
          breakingMessage: msg.breakingMessage,
          body: msg.body,
        };
        draft.hasManualEdits = true;
        draft.errorMessage = undefined;
        const seq = (this.draftEditSeq.get(repoRoot) ?? 0) + 1;
        this.draftEditSeq.set(repoRoot, seq);

        const cfg = vscode.workspace.getConfiguration('conventionalize');
        const currentIncludeBody = cfg.get<boolean>('includeBody') ?? false;
        if (msg.includeBody !== currentIncludeBody) {
          await cfg.update('includeBody', msg.includeBody, vscode.ConfigurationTarget.Global);
        }

        if (this.draftEditSeq.get(repoRoot) !== seq) {
          return;
        }

        const provider = (cfg.get<ProviderKind>('provider') || 'heuristic') as ProviderKind;
        const hasApiKey = Boolean(await this.deps.resolveApiKey(provider));
        if (this.draftEditSeq.get(repoRoot) !== seq) {
          return;
        }
        await this.postState({
          repoName: repoBasename(repoRoot),
          repoRoot,
          hasMultipleRepos: (git?.repositories.length || 0) > 1,
          stagedCount,
          unstagedCount: repo.state.workingTreeChanges?.length || 0,
          usedUnstaged: draft.usedUnstaged,
          files: draft.files,
          totalAdditions: draft.totalAdditions,
          totalDeletions: draft.totalDeletions,
          provider,
          hasApiKey,
          includeBody: msg.includeBody,
          isGenerating: this.isGenerating,
          usedFallback: draft.usedFallback,
          fallbackReason: draft.fallbackReason,
          errorMessage: draft.errorMessage,
          commit: draft.commit,
          formattedPreview: this.formatDraft(draft.commit, msg.includeBody),
        });
        return;
      }

      case 'generate':
        await this.handleGenerate(msg.source !== 'unstaged');
        return;

      case 'fillCommitBox': {
        const git = await this.deps.getGitAPI();
        const repo = resolveRepositorySilent(git, this.deps.selection);
        if (!repo) return;
        const cfg = vscode.workspace.getConfiguration('conventionalize');
        const includeBody = cfg.get<boolean>('includeBody') ?? false;
        const draft = this.getOrCreateDraft(repo.rootUri.fsPath, repo.state.indexChanges?.length || 0);
        const formatted = this.formatDraft(draft.commit, includeBody);
        if (formatted) {
          repo.inputBox.value = formatted;
        }
        return;
      }

      case 'commit':
        await this.handleCommit();
        return;
    }
  }

  private async handleGenerate(useStaged: boolean): Promise<void> {
    if (this.isGenerating) {
      return;
    }
    const git = await this.deps.getGitAPI();
    const repo = resolveRepositorySilent(git, this.deps.selection);
    if (!repo) {
      vscode.window.showWarningMessage('No active Git repository detected.');
      return;
    }

    const cfg = vscode.workspace.getConfiguration('conventionalize');
    const provider = (cfg.get<ProviderKind>('provider') || 'heuristic') as ProviderKind;
    const includeBody = cfg.get<boolean>('includeBody') ?? false;
    const repoRoot = repo.rootUri.fsPath;
    const draft = this.getOrCreateDraft(repoRoot, repo.state.indexChanges?.length || 0);

    this.isGenerating = true;
    draft.errorMessage = undefined;
    await this.refreshState();

    try {
      const { diff, result } = await this.deps.generateForRepo(repo, useStaged, provider);
      this.drafts.set(repoRoot, {
        commit: toPanelCommit(result.commit),
        usedUnstaged: !useStaged,
        hasManualEdits: false,
        lastStagedCount: repo.state.indexChanges?.length || 0,
        files: toFileSummaries(diff),
        totalAdditions: diff.totalAdditions,
        totalDeletions: diff.totalDeletions,
        usedFallback: result.usedFallback,
        fallbackReason: result.fallbackReason,
        errorMessage: undefined,
      });

      const updated = this.drafts.get(repoRoot)!;
      const formatted = this.formatDraft(updated.commit, includeBody);
      if (formatted) {
        repo.inputBox.value = formatted;
      }
      this.deps.outputChannel.appendLine(
        `[${new Date().toISOString()}] panel generate provider=${result.providerUsed} fallback=${result.usedFallback}`
      );
    } catch (err) {
      const message = (err as Error).message;
      draft.errorMessage = message;
      this.deps.outputChannel.appendLine(`[${new Date().toISOString()}] Panel error: ${message}`);
    } finally {
      this.isGenerating = false;
      await this.refreshState();
    }
  }

  private async handleCommit(): Promise<void> {
    if (this.isGenerating) {
      return;
    }

    const git = await this.deps.getGitAPI();
    const repo = resolveRepositorySilent(git, this.deps.selection);
    if (!repo) {
      vscode.window.showWarningMessage('No active Git repository detected.');
      return;
    }

    const stagedCount = repo.state.indexChanges?.length || 0;
    if (stagedCount === 0) {
      vscode.window.showWarningMessage(
        'No staged changes found. Stage changes before committing with Conventionalize.'
      );
      return;
    }

    const cfg = vscode.workspace.getConfiguration('conventionalize');
    const includeBody = cfg.get<boolean>('includeBody') ?? false;
    const repoRoot = repo.rootUri.fsPath;
    const draft = this.getOrCreateDraft(repoRoot, stagedCount);
    const formatted = this.formatDraft(draft.commit, includeBody);

    if (!formatted) {
      vscode.window.showWarningMessage('Enter a commit subject before committing.');
      return;
    }

    this.isGenerating = true;
    draft.errorMessage = undefined;
    await this.refreshState();

    try {
      repo.inputBox.value = formatted;
      await repo.commit(formatted);
      this.drafts.delete(repoRoot);
      this.deps.onDidCommit?.(repo);
      vscode.window.showInformationMessage(`Committed: "${formatted.split('\n')[0]}"`);
    } catch (err) {
      const message = (err as Error).message;
      draft.errorMessage = message;
      this.deps.outputChannel.appendLine(`[${new Date().toISOString()}] Commit error: ${message}`);
      vscode.window.showErrorMessage(`Conventionalize commit failed: ${message}`);
    } finally {
      this.isGenerating = false;
      await this.refreshState();
    }
  }
}
