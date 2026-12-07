import * as vscode from 'vscode';

export interface GitExtension {
  getAPI(version: 1): GitAPI;
}

export interface GitAPI {
  repositories: Repository[];
  getRepository(uri: vscode.Uri): Repository | null;
}

export interface Repository {
  rootUri: vscode.Uri;
  inputBox: {
    value: string;
  };
  state: {
    indexChanges: Change[];
    workingTreeChanges: Change[];
  };
  diff(staged?: boolean): Promise<string>;
  commit(message: string): Promise<void>;
}

export interface Change {
  uri: vscode.Uri;
  status: number;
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

function repoBasename(fsPath: string): string {
  const normalized = fsPath.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || fsPath;
}

export async function getActiveRepository(
  git: GitAPI,
  sourceControlArg?: any
): Promise<Repository | undefined> {
  const targetUri = extractUri(sourceControlArg);
  if (targetUri) {
    const repo = git.getRepository(targetUri);
    if (repo) return repo;
  }

  if (vscode.window.activeTextEditor) {
    const docUri = vscode.window.activeTextEditor.document.uri;
    const repo = git.getRepository(docUri);
    if (repo) return repo;
  }

  if (git.repositories.length === 1) {
    return git.repositories[0];
  }

  if (git.repositories.length > 1) {
    const items = git.repositories.map((repo) => ({
      label: repoBasename(repo.rootUri.fsPath),
      description: repo.rootUri.fsPath,
      repo,
    }));
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select Git repository for Conventionalize',
    });
    return picked?.repo;
  }

  return undefined;
}
