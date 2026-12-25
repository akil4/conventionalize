import * as vscode from 'vscode';
import { GitAPI, RepoSelectionState, resolveRepositorySilent } from './git-provider.js';

export interface StatusBarController {
  refresh(git?: GitAPI): void;
  dispose(): void;
}

export function createStatusBarController(selection: RepoSelectionState): StatusBarController {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  item.command = 'conventionalize.generate';
  item.text = '$(sparkle) Conventionalize';
  item.tooltip = 'Generate Conventional Commit message';
  item.show();

  const refresh = (git?: GitAPI): void => {
    const repo = resolveRepositorySilent(git, selection);
    if (!repo) {
      item.text = '$(sparkle) Conventionalize';
      item.tooltip = 'No active Git repository';
      return;
    }

    const stagedCount = repo.state.indexChanges?.length || 0;
    const unstagedCount = repo.state.workingTreeChanges?.length || 0;
    const rawProvider = (vscode.workspace.getConfiguration('conventionalize').get<string>('provider') || 'heuristic').toLowerCase();
    const provider =
      rawProvider === 'claude' || rawProvider === 'anthropic'
        ? 'claude'
        : rawProvider === 'openai' || rawProvider === 'chatgpt'
        ? 'openai'
        : rawProvider === 'gemini' || rawProvider === 'google'
        ? 'gemini'
        : 'heuristic';

    if (stagedCount > 0) {
      item.text = `$(sparkle) Conventionalize (${stagedCount} staged)`;
      item.tooltip = `Generate commit message (provider: ${provider})`;
      return;
    }

    if (unstagedCount > 0) {
      item.text = '$(sparkle) Conventionalize (0 staged)';
      item.tooltip = `No staged changes (${unstagedCount} unstaged) — click to generate`;
      return;
    }

    item.text = '$(sparkle) Conventionalize';
    item.tooltip = 'Working tree clean';
  };

  return {
    refresh,
    dispose: () => item.dispose(),
  };
}
