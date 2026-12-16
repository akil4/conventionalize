import { describe, it, expect, vi, beforeEach } from 'vitest';

const statusBarItem = {
  text: '',
  tooltip: '',
  command: '',
  show: vi.fn(),
  dispose: vi.fn(),
};
const createStatusBarItem = vi.fn(() => statusBarItem);
const getConfiguration = vi.fn();

vi.mock('vscode', () => ({
  window: {
    activeTextEditor: undefined,
    createStatusBarItem,
    showQuickPick: vi.fn(),
  },
  workspace: { getConfiguration },
  extensions: { getExtension: vi.fn() },
  StatusBarAlignment: { Left: 1, Right: 2 },
}));

describe('createStatusBarController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    statusBarItem.text = '';
    statusBarItem.tooltip = '';
    statusBarItem.command = '';
    getConfiguration.mockReturnValue({ get: (k: string) => (k === 'provider' ? 'gemini' : undefined) });
  });

  it('shows staged count, unstaged hint, clean tree, and no-repo states with provider tooltip', async () => {
    const { createRepoSelectionState } = await import('../packages/vscode/src/git-provider.js');
    const { createStatusBarController } = await import('../packages/vscode/src/status-bar.js');

    const ctrl = createStatusBarController(createRepoSelectionState());
    expect(statusBarItem.command).toBe('conventionalize.generate');
    expect(statusBarItem.show).toHaveBeenCalledTimes(1);

    ctrl.refresh(undefined);
    expect(statusBarItem.text).toBe('$(sparkle) Conventionalize');
    expect(statusBarItem.tooltip).toBe('No active Git repository');

    const makeGit = (staged: number, unstaged: number): any => ({
      repositories: [
        {
          rootUri: { fsPath: '/repo' },
          inputBox: { value: '' },
          state: {
            indexChanges: Array.from({ length: staged }, () => ({})),
            workingTreeChanges: Array.from({ length: unstaged }, () => ({})),
          },
          diff: vi.fn(),
          commit: vi.fn(),
        },
      ],
      getRepository: () => null,
    });

    ctrl.refresh(makeGit(3, 1));
    expect(statusBarItem.text).toBe('$(sparkle) Conventionalize (3 staged)');
    expect(statusBarItem.tooltip).toBe('Generate commit message (provider: gemini)');

    ctrl.refresh(makeGit(0, 2));
    expect(statusBarItem.text).toBe('$(sparkle) Conventionalize (0 staged)');
    expect(statusBarItem.tooltip).toBe('No staged changes (2 unstaged) — click to generate');

    ctrl.refresh(makeGit(0, 0));
    expect(statusBarItem.text).toBe('$(sparkle) Conventionalize');
    expect(statusBarItem.tooltip).toBe('Working tree clean');

    ctrl.dispose();
    expect(statusBarItem.dispose).toHaveBeenCalledTimes(1);
  });
});
