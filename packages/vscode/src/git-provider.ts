import * as vscode from 'vscode';

export interface GitExtension {
  getAPI(version: 1): GitAPI;
}

export interface GitAPI {
  repositories: Repository[];
  getRepository(uri: vscode.Uri): Repository | null;
  onDidOpenRepository?: vscode.Event<Repository>;
  onDidCloseRepository?: vscode.Event<Repository>;
}

export interface Repository {
  rootUri: vscode.Uri;
  inputBox: {
    value: string;
  };
  state: {
    indexChanges: Change[];
    workingTreeChanges: Change[];
    onDidChange?: vscode.Event<void>;
  };
  diff(staged?: boolean): Promise<string>;
  commit(message: string): Promise<void>;
}

export interface Change {
  uri: vscode.Uri;
  status: number;
}

export interface RepoSelectionState {
  selectedRepoRoot?: string;
  lastEditorRepoRoot?: string;
}

export function createRepoSelectionState(): RepoSelectionState {
  return {};
}

export async function getGitAPI(): Promise<GitAPI | undefined> {
  const gitExtension = vscode.extensions.getExtension<GitExtension>('vscode.git');
  if (!gitExtension) {
    return undefined;
  }

  const exports = gitExtension.isActive ? gitExtension.exports : await gitExtension.activate();
  return exports?.getAPI(1);
}

function extractUri(sourceControlArg: any): vscode.Uri | undefined {
  if (!sourceControlArg) {
    return undefined;
  }
  if (typeof sourceControlArg.fsPath === 'string' && typeof sourceControlArg.scheme === 'string') {
    return sourceControlArg as vscode.Uri;
  }
  return sourceControlArg.rootUri || sourceControlArg._rootUri;
}

export function repoBasename(fsPath: string): string {
  const normalized = fsPath.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || fsPath;
}

export function syncSelectionFromEditor(
  git: GitAPI,
  selection: RepoSelectionState,
  docUri?: vscode.Uri
): boolean {
  const uri = docUri ?? vscode.window.activeTextEditor?.document.uri;
  if (!uri) {
    return false;
  }

  const repo = git.getRepository(uri);
  if (!repo) {
    return false;
  }

  const root = repo.rootUri.fsPath;
  if (root === selection.lastEditorRepoRoot) {
    return false;
  }

  selection.lastEditorRepoRoot = root;
  const changed = selection.selectedRepoRoot !== root;
  selection.selectedRepoRoot = root;
  return changed;
}

export function resolveRepositorySilent(
  git: GitAPI | undefined,
  selection?: RepoSelectionState
): Repository | undefined {
  if (!git || git.repositories.length === 0) {
    return undefined;
  }

  if (selection?.selectedRepoRoot) {
    const selected = git.repositories.find((r) => r.rootUri.fsPath === selection.selectedRepoRoot);
    if (selected) return selected;
  }

  if (vscode.window.activeTextEditor) {
    const docUri = vscode.window.activeTextEditor.document.uri;
    const repo = git.getRepository(docUri);
    if (repo) return repo;
  }

  return git.repositories[0];
}

export async function pickRepository(
  git: GitAPI,
  selection?: RepoSelectionState
): Promise<Repository | undefined> {
  if (git.repositories.length === 0) {
    return undefined;
  }

  if (git.repositories.length === 1) {
    if (selection) {
      selection.selectedRepoRoot = git.repositories[0].rootUri.fsPath;
    }
    return git.repositories[0];
  }

  const items = git.repositories.map((repo) => ({
    label: repoBasename(repo.rootUri.fsPath),
    description: repo.rootUri.fsPath,
    repo,
  }));
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: 'Select Git repository for Conventionalize',
  });
  if (picked?.repo && selection) {
    selection.selectedRepoRoot = picked.repo.rootUri.fsPath;
  }
  return picked?.repo;
}

export async function getActiveRepository(
  git: GitAPI,
  sourceControlArg?: any,
  selection?: RepoSelectionState
): Promise<Repository | undefined> {
  const targetUri = extractUri(sourceControlArg);
  if (targetUri) {
    const repo = git.getRepository(targetUri);
    if (repo) {
      if (selection) selection.selectedRepoRoot = repo.rootUri.fsPath;
      return repo;
    }
  }

  if (selection?.selectedRepoRoot) {
    const selected = git.repositories.find((r) => r.rootUri.fsPath === selection.selectedRepoRoot);
    if (selected) return selected;
  }

  if (vscode.window.activeTextEditor) {
    const docUri = vscode.window.activeTextEditor.document.uri;
    const repo = git.getRepository(docUri);
    if (repo) {
      if (selection) selection.selectedRepoRoot = repo.rootUri.fsPath;
      return repo;
    }
  }

  if (git.repositories.length === 1) {
    return git.repositories[0];
  }

  if (git.repositories.length > 1) {
    return pickRepository(git, selection);
  }

  return undefined;
}
