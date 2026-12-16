import { describe, it, expect, vi, beforeEach } from 'vitest';

const showQuickPick = vi.fn();
const getExtension = vi.fn();
let activeTextEditor: any = undefined;

vi.mock('vscode', () => ({
  window: {
    get activeTextEditor() {
      return activeTextEditor;
    },
    showQuickPick,
  },
  extensions: { getExtension },
}));

function makeRepo(fsPath: string) {
  return {
    rootUri: { fsPath, path: fsPath, scheme: 'file' },
    inputBox: { value: '' },
    state: { indexChanges: [], workingTreeChanges: [], onDidChange: vi.fn(() => ({ dispose: vi.fn() })) },
    diff: vi.fn(),
    commit: vi.fn(),
  };
}

describe('git-provider repo selection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    activeTextEditor = undefined;
  });

  it('syncSelectionFromEditor only switches when entering a different repository', async () => {
    const repoA = makeRepo('/repos/a');
    const repoB = makeRepo('/repos/b');
    const git: any = {
      repositories: [repoA, repoB],
      getRepository: (uri: any) => (uri.fsPath.startsWith('/repos/b') ? repoB : repoA),
    };

    const { createRepoSelectionState, pickRepository, syncSelectionFromEditor, resolveRepositorySilent } =
      await import('../packages/vscode/src/git-provider.js');

    const selection = createRepoSelectionState();
    syncSelectionFromEditor(git, selection, { fsPath: '/repos/a/index.ts', scheme: 'file' } as any);
    expect(selection.selectedRepoRoot).toBe('/repos/a');

    showQuickPick.mockResolvedValue({ label: 'b', repo: repoB });
    await pickRepository(git, selection);
    expect(selection.selectedRepoRoot).toBe('/repos/b');

    // Focusing another file in repo A while lastEditorRepoRoot was already A keeps manual pick B
    const changedSameRepo = syncSelectionFromEditor(git, selection, { fsPath: '/repos/a/other.ts', scheme: 'file' } as any);
    expect(changedSameRepo).toBe(false);
    expect(resolveRepositorySilent(git, selection)).toBe(repoB);

    // Switching back after touching B and returning to A follows the editor
    syncSelectionFromEditor(git, selection, { fsPath: '/repos/b/main.ts', scheme: 'file' } as any);
    const changedToA = syncSelectionFromEditor(git, selection, { fsPath: '/repos/a/index.ts', scheme: 'file' } as any);
    expect(changedToA).toBe(true);
    expect(resolveRepositorySilent(git, selection)).toBe(repoA);
  });

  it('getActiveRepository uses selection.selectedRepoRoot before QuickPick', async () => {
    const repoA = makeRepo('/repos/a');
    const repoB = makeRepo('/repos/b');
    const git: any = {
      repositories: [repoA, repoB],
      getRepository: () => null,
    };

    const { createRepoSelectionState, getActiveRepository } =
      await import('../packages/vscode/src/git-provider.js');

    const selection = createRepoSelectionState();
    selection.selectedRepoRoot = '/repos/b';

    const repo = await getActiveRepository(git, undefined, selection);
    expect(repo).toBe(repoB);
    expect(showQuickPick).not.toHaveBeenCalled();
  });

  it('resolveRepositorySilent falls back to activeTextEditor then repositories[0]', async () => {
    const repoA = makeRepo('/repos/a');
    const repoB = makeRepo('/repos/b');
    const git: any = {
      repositories: [repoA, repoB],
      getRepository: (uri: any) => (uri.fsPath.startsWith('/repos/b') ? repoB : null),
    };
    activeTextEditor = { document: { uri: { fsPath: '/repos/b/app.ts', scheme: 'file' } } };

    const { resolveRepositorySilent } = await import('../packages/vscode/src/git-provider.js');
    expect(resolveRepositorySilent(git)).toBe(repoB);

    activeTextEditor = undefined;
    expect(resolveRepositorySilent(git)).toBe(repoA);
  });
});
