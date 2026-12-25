import { describe, it, expect, vi, beforeEach } from 'vitest';

const showWarningMessage = vi.fn();
const showInformationMessage = vi.fn();
const showErrorMessage = vi.fn();
const showQuickPick = vi.fn();
const executeCommand = vi.fn();
const getConfiguration = vi.fn();

vi.mock('vscode', () => ({
  window: {
    activeTextEditor: undefined,
    showWarningMessage,
    showInformationMessage,
    showErrorMessage,
    showQuickPick,
  },
  workspace: {
    getConfiguration,
  },
  commands: {
    executeCommand,
  },
  extensions: {
    getExtension: vi.fn(),
  },
  ConfigurationTarget: {
    Global: 1,
    Workspace: 2,
    WorkspaceFolder: 3,
  },
}));

function makeRepo(fsPath: string, stagedCount = 1, unstagedCount = 0) {
  const repo: any = {
    rootUri: { fsPath, path: fsPath, scheme: 'file' },
    inputBox: { value: '' },
    state: {
      indexChanges: Array.from({ length: stagedCount }, (_, i) => ({
        uri: { fsPath: `${fsPath}/file-${i}.ts` },
        status: 1,
      })),
      workingTreeChanges: Array.from({ length: unstagedCount }, (_, i) => ({
        uri: { fsPath: `${fsPath}/unstaged-${i}.ts` },
        status: 1,
      })),
    },
    diff: vi.fn().mockResolvedValue(
      'diff --git a/src/auth/login.ts b/src/auth/login.ts\n' +
        'new file mode 100644\n' +
        '+++ b/src/auth/login.ts\n' +
        '+export function login() { return true; }\n'
    ),
    commit: vi.fn(async () => {
      repo.state.indexChanges = [];
    }),
  };
  return repo;
}

describe('ConventionalizeViewProvider', () => {
  let configValues: Record<string, any>;
  let configUpdate: ReturnType<typeof vi.fn>;
  let postedMessages: any[];
  let messageListener: ((msg: any) => Promise<void>) | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    postedMessages = [];
    messageListener = undefined;
    configValues = {
      provider: 'heuristic',
      includeBody: false,
      autoCommit: false,
      ticketPrefix: '',
      defaultScope: '',
    };
    configUpdate = vi.fn(async (key: string, val: any) => {
      configValues[key] = val;
    });
    getConfiguration.mockImplementation(() => ({
      get: (key: string) => configValues[key],
      update: configUpdate,
    }));
  });

  async function setupProvider(repos: any[], opts: { apiKey?: string; generateResult?: any } = {}) {
    const { createRepoSelectionState } = await import('../packages/vscode/src/git-provider.js');
    const { ConventionalizeViewProvider } = await import('../packages/vscode/src/panel-provider.js');

    const selection = createRepoSelectionState();
    const gitApi: any = {
      repositories: repos,
      getRepository: () => null,
    };
    const generateForRepo = vi.fn().mockImplementation(async (repo: any, useStaged: boolean) => {
      if (opts.generateResult) return opts.generateResult;
      const { parseGitDiff, classifyDiff } = await import('@conventionalize/core/pure');
      const raw = await repo.diff(useStaged);
      const diff = parseGitDiff(raw);
      return {
        diff,
        result: {
          commit: classifyDiff(diff),
          providerUsed: configValues.provider,
          usedFallback: false,
        },
      };
    });

    const resolveApiKey = vi.fn(async () => opts.apiKey);
    const onDidSwitchRepo = vi.fn();
    const provider = new ConventionalizeViewProvider({
      context: { subscriptions: [], extensionUri: { fsPath: '/ext' } } as any,
      selection,
      outputChannel: { appendLine: vi.fn(), show: vi.fn(), dispose: vi.fn() } as any,
      getGitAPI: async () => gitApi,
      resolveApiKey,
      generateForRepo,
      onDidSwitchRepo,
    });

    const webviewView: any = {
      webview: {
        options: {},
        cspSource: 'https://vscode-cdn.net',
        html: '',
        postMessage: vi.fn(async (msg: any) => {
          postedMessages.push(msg);
          return true;
        }),
        onDidReceiveMessage: vi.fn((cb: (msg: any) => Promise<void>) => {
          messageListener = cb;
          return { dispose: vi.fn() };
        }),
      },
      onDidDispose: vi.fn(() => ({ dispose: vi.fn() })),
    };

    provider.resolveWebviewView(webviewView);
    return { provider, selection, gitApi, generateForRepo, resolveApiKey, onDidSwitchRepo, webviewView };
  }

  function lastState() {
    const last = postedMessages[postedMessages.length - 1];
    return last?.state;
  }

  it('never invokes generateForRepo passively under llm providers and hides secret keys', async () => {
    configValues.provider = 'openai';
    const repo = makeRepo('/repos/a', 1, 0);
    const { generateForRepo } = await setupProvider([repo], { apiKey: 'sk-secret-123' });

    await messageListener!({ type: 'ready' });

    expect(generateForRepo).not.toHaveBeenCalled();
    const state = lastState();
    expect(state.provider).toBe('openai');
    expect(state.hasApiKey).toBe(true);
    expect(JSON.stringify(state)).not.toContain('sk-secret-123');
  });

  it('auto-drafts locally under heuristic and preserves manual edits on passive refresh', async () => {
    const repo = makeRepo('/repos/a', 1, 0);
    const { provider } = await setupProvider([repo]);

    await messageListener!({ type: 'ready' });
    expect(lastState().commit.type).toBe('feat');

    await messageListener!({
      type: 'updateDraft',
      commitType: 'refactor',
      scope: 'custom',
      subject: 'custom subject',
      isBreaking: false,
      breakingMessage: '',
      body: 'edited body',
      includeBody: false,
    });

    await provider.scheduleRefresh(true);
    expect(lastState().commit.type).toBe('refactor');
    expect(lastState().commit.subject).toBe('custom subject');
  });

  it('clears cached draft and manual edits when stagedCount drops from >0 to 0', async () => {
    const repo = makeRepo('/repos/a', 1, 0);
    const { provider } = await setupProvider([repo]);

    await messageListener!({ type: 'ready' });
    await messageListener!({
      type: 'updateDraft',
      commitType: 'feat',
      scope: 'auth',
      subject: 'custom subject',
      isBreaking: false,
      breakingMessage: '',
      body: '',
      includeBody: false,
    });

    repo.state.indexChanges = [];
    await provider.scheduleRefresh(true);

    expect(lastState().stagedCount).toBe(0);
    expect(lastState().commit.subject).toBe('');
  });

  it('panel generate fills inputBox without auto-committing even when autoCommit is true', async () => {
    configValues.autoCommit = true;
    const repo = makeRepo('/repos/a', 1, 0);
    await setupProvider([repo]);

    await messageListener!({ type: 'ready' });
    await messageListener!({ type: 'generate', source: 'staged' });

    expect(repo.inputBox.value).toBe('feat(auth): implement login functionality');
    expect(repo.commit).not.toHaveBeenCalled();
  });

  it('refuses commit when stagedCount is 0 and commits + clears draft when stagedCount > 0', async () => {
    const repo = makeRepo('/repos/a', 0, 1);
    await setupProvider([repo]);

    await messageListener!({ type: 'ready' });
    await messageListener!({ type: 'generate', source: 'unstaged' });
    await messageListener!({ type: 'commit' });

    expect(repo.commit).not.toHaveBeenCalled();
    expect(showWarningMessage).toHaveBeenCalledWith(expect.stringMatching(/staged/i));

    repo.state.indexChanges = [{ uri: { fsPath: '/repos/a/src/auth/login.ts' }, status: 1 }];
    await messageListener!({ type: 'generate', source: 'staged' });
    await messageListener!({ type: 'commit' });

    expect(repo.commit).toHaveBeenCalledWith('feat(auth): implement login functionality');
    expect(lastState().commit.subject).toBe('');
  });

  it('persists provider and includeBody changes globally', async () => {
    const repo = makeRepo('/repos/a', 1, 0);
    await setupProvider([repo]);

    await messageListener!({ type: 'ready' });
    await messageListener!({ type: 'setProvider', provider: 'claude' });
    await messageListener!({
      type: 'updateDraft',
      commitType: 'feat',
      scope: 'auth',
      subject: 'hello',
      isBreaking: false,
      breakingMessage: '',
      body: '',
      includeBody: true,
    });

    expect(configUpdate).toHaveBeenCalledWith('provider', 'claude', 1);
    expect(configUpdate).toHaveBeenCalledWith('includeBody', true, 1);
  });

  it('keeps drafts isolated per repository across switchRepo', async () => {
    const repoA = makeRepo('/repos/a', 1, 0);
    const repoB = makeRepo('/repos/b', 1, 0);
    repoB.diff.mockResolvedValue(
      'diff --git a/docs/guide.md b/docs/guide.md\n+++ b/docs/guide.md\n+# Guide\n'
    );
    await setupProvider([repoA, repoB]);

    await messageListener!({ type: 'ready' });
    await messageListener!({
      type: 'updateDraft',
      commitType: 'feat',
      scope: 'a',
      subject: 'repo A manual edit',
      isBreaking: false,
      breakingMessage: '',
      body: '',
      includeBody: false,
    });

    showQuickPick.mockResolvedValueOnce({ label: 'b', repo: repoB });
    await messageListener!({ type: 'switchRepo' });
    expect(lastState().repoName).toBe('b');
    expect(lastState().commit.type).toBe('docs');

    showQuickPick.mockResolvedValueOnce({ label: 'a', repo: repoA });
    await messageListener!({ type: 'switchRepo' });
    expect(lastState().repoName).toBe('a');
    expect(lastState().commit.subject).toBe('repo A manual edit');
  });

  it('invokes onDidSwitchRepo with git API when switching repositories', async () => {
    const repoA = makeRepo('/repos/a', 1, 0);
    const repoB = makeRepo('/repos/b', 2, 0);
    const { gitApi, onDidSwitchRepo } = await setupProvider([repoA, repoB]);

    await messageListener!({ type: 'ready' });
    showQuickPick.mockResolvedValueOnce({ label: 'b', repo: repoB });
    await messageListener!({ type: 'switchRepo' });

    expect(onDidSwitchRepo).toHaveBeenCalledWith(gitApi);
  });

  it('handles repo.commit failures gracefully and blocks concurrent commit calls', async () => {
    const repo = makeRepo('/repos/a', 1, 0);
    let rejectCommit!: (err: Error) => void;
    repo.commit = vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectCommit = reject;
        })
    );
    await setupProvider([repo]);

    await messageListener!({ type: 'ready' });
    const firstCommitPromise = messageListener!({ type: 'commit' });
    await new Promise((r) => setTimeout(r, 0));
    expect(lastState().isGenerating).toBe(true);

    // Second click while commit is in flight should be ignored
    await messageListener!({ type: 'commit' });
    expect(repo.commit).toHaveBeenCalledTimes(1);

    rejectCommit(new Error('pre-commit hook failed'));
    await firstCommitPromise;

    expect(showErrorMessage).toHaveBeenCalledWith(expect.stringMatching(/pre-commit hook failed/));
    expect(lastState().errorMessage).toBe('pre-commit hook failed');
    expect(lastState().isGenerating).toBe(false);
  });

  it('records manual draft edits before awaiting includeBody update so concurrent refresh or typing is not overwritten', async () => {
    const repo = makeRepo('/repos/a', 1, 0);
    const { provider } = await setupProvider([repo]);

    let resolveConfigUpdate!: () => void;
    configUpdate.mockImplementation(async (key: string, val: any) => {
      configValues[key] = val;
      if (key === 'includeBody') {
        await new Promise<void>((resolve) => {
          resolveConfigUpdate = resolve;
        });
      }
    });

    await messageListener!({ type: 'ready' });

    const firstEdit = messageListener!({
      type: 'updateDraft',
      commitType: 'feat',
      scope: 'auth',
      subject: 'typed first',
      isBreaking: false,
      breakingMessage: '',
      body: '',
      includeBody: true,
    });

    // While configUpdate is still pending, an onDidChangeConfiguration refresh and a newer keystroke arrive
    await provider.scheduleRefresh(true);
    await messageListener!({
      type: 'updateDraft',
      commitType: 'feat',
      scope: 'auth',
      subject: 'typed faster',
      isBreaking: false,
      breakingMessage: '',
      body: '',
      includeBody: true,
    });

    resolveConfigUpdate();
    await firstEdit;

    expect(lastState().commit.subject).toBe('typed faster');
  });

  it('persists model updates respecting workspace overrides and passes active provider on setApiKey', async () => {
    const repo = makeRepo('/repos/a', 1, 0);
    await setupProvider([repo]);

    configValues.provider = 'gemini';
    getConfiguration.mockImplementation(() => ({
      get: (key: string) => configValues[key],
      inspect: (key: string) => (key === 'model' ? { workspaceValue: 'old-model' } : undefined),
      update: configUpdate,
    }));

    await messageListener!({ type: 'ready' });
    await messageListener!({ type: 'setModel', model: 'gemini-3.8-flash' });
    expect(configUpdate).toHaveBeenCalledWith('model', 'gemini-3.8-flash', 2);
    expect(lastState().model).toBe('gemini-3.8-flash');

    await messageListener!({ type: 'setApiKey' });
    expect(executeCommand).toHaveBeenCalledWith('conventionalize.setApiKey', 'gemini');
  });

  it('clears stale unedited heuristic draft when switching provider to gemini', async () => {
    const repo = makeRepo('/repos/a', 1, 0);
    await setupProvider([repo]);

    await messageListener!({ type: 'ready' });
    expect(lastState().commit.subject).toContain('login');

    await messageListener!({ type: 'setProvider', provider: 'gemini' });
    expect(lastState().provider).toBe('gemini');
    expect(lastState().commit.subject).toBe('');
  });

  it('pulls live available models on refreshModels and passes forceRefresh', async () => {
    const { createRepoSelectionState } = await import('../packages/vscode/src/git-provider.js');
    const { ConventionalizeViewProvider } = await import('../packages/vscode/src/panel-provider.js');

    configValues.provider = 'gemini';
    const listModels = vi.fn().mockResolvedValue({
      models: [{ id: 'gemini-4-carbon', label: 'gemini-4-carbon' }],
      source: 'live',
    });

    const provider = new ConventionalizeViewProvider({
      context: { subscriptions: [], extensionUri: { fsPath: '/ext' } } as any,
      selection: createRepoSelectionState(),
      outputChannel: { appendLine: vi.fn(), show: vi.fn(), dispose: vi.fn() } as any,
      getGitAPI: async () => ({ repositories: [makeRepo('/repos/a', 1, 0)], getRepository: () => null } as any),
      resolveApiKey: async () => 'AIza-key',
      listModels,
      generateForRepo: vi.fn(),
    });

    provider.resolveWebviewView({
      webview: {
        options: {},
        cspSource: 'https://vscode-cdn.net',
        html: '',
        postMessage: vi.fn(async (msg: any) => {
          postedMessages.push(msg);
          return true;
        }),
        onDidReceiveMessage: vi.fn((cb: any) => {
          messageListener = cb;
          return { dispose: vi.fn() };
        }),
      },
      onDidDispose: vi.fn(() => ({ dispose: vi.fn() })),
    } as any);

    await messageListener!({ type: 'ready' });
    expect(listModels).toHaveBeenCalledWith('gemini', false);
    expect(lastState().modelsSource).toBe('live');
    expect(lastState().availableModels).toEqual([{ id: 'gemini-4-carbon', label: 'gemini-4-carbon' }]);

    await messageListener!({ type: 'refreshModels' });
    expect(listModels).toHaveBeenCalledWith('gemini', true);
    expect(lastState().modelsLoading).toBe(false);
  });

  it('normalizes legacy removed providers like vscode-lm to heuristic safely', async () => {
    const repo = makeRepo('/repos/a', 1, 0);
    configValues.provider = 'vscode-lm';
    await setupProvider([repo]);

    await messageListener!({ type: 'ready' });
    expect(lastState().provider).toBe('heuristic');
  });
});
