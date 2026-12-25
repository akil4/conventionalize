import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';

const commandsMap = new Map<string, (...args: any[]) => any>();
const showErrorMessage = vi.fn();
const showWarningMessage = vi.fn();
const showInformationMessage = vi.fn();
const showQuickPick = vi.fn();
const showInputBox = vi.fn();
const appendLine = vi.fn();
const createOutputChannel = vi.fn(() => ({
  appendLine,
  dispose: vi.fn(),
  show: vi.fn(),
}));
const getExtension = vi.fn();
const getConfiguration = vi.fn();
const selectChatModels = vi.fn();
const executeCommand = vi.fn();
const statusBarItem = {
  text: '',
  tooltip: '',
  command: '',
  show: vi.fn(),
  dispose: vi.fn(),
};
const createStatusBarItem = vi.fn(() => statusBarItem);
const registeredViews = new Map<string, any>();
const registerWebviewViewProvider = vi.fn((id: string, provider: any, _opts?: any) => {
  registeredViews.set(id, provider);
  return { dispose: vi.fn() };
});
const onDidChangeActiveTextEditor = vi.fn(() => ({ dispose: vi.fn() }));
const onDidChangeConfiguration = vi.fn(() => ({ dispose: vi.fn() }));

let activeTextEditor: any = undefined;

class MockCancellationTokenSource {
  token = {
    isCancellationRequested: false,
    onCancellationRequested: vi.fn(() => ({ dispose: vi.fn() })),
  };
  cancel = vi.fn(() => {
    this.token.isCancellationRequested = true;
  });
  dispose = vi.fn();
}

vi.mock('vscode', () => ({
  commands: {
    registerCommand: vi.fn((id: string, cb: (...args: any[]) => any) => {
      commandsMap.set(id, cb);
      return { dispose: vi.fn() };
    }),
    executeCommand,
  },
  window: {
    get activeTextEditor() {
      return activeTextEditor;
    },
    showErrorMessage,
    showWarningMessage,
    showInformationMessage,
    showQuickPick,
    showInputBox,
    createOutputChannel,
    createStatusBarItem,
    registerWebviewViewProvider,
    onDidChangeActiveTextEditor,
    withProgress: vi.fn(async (_opts: any, task: any) => {
      const progress = { report: vi.fn() };
      const token = {
        isCancellationRequested: false,
        onCancellationRequested: vi.fn(() => ({ dispose: vi.fn() })),
      };
      return task(progress, token);
    }),
  },
  workspace: {
    getConfiguration,
    onDidChangeConfiguration,
  },
  extensions: {
    getExtension,
  },
  lm: {
    selectChatModels,
  },
  LanguageModelChatMessage: {
    User: vi.fn((content: string) => ({ role: 'user', content })),
  },
  ProgressLocation: {
    Notification: 15,
    SourceControl: 1,
  },
  StatusBarAlignment: {
    Left: 1,
    Right: 2,
  },
  ConfigurationTarget: {
    Global: 1,
    Workspace: 2,
    WorkspaceFolder: 3,
  },
  CancellationTokenSource: MockCancellationTokenSource,
  Uri: {
    file: (fsPath: string) => ({ fsPath, path: fsPath }),
  },
}));

function makeRepo(overrides: Record<string, any> = {}) {
  return {
    rootUri: { fsPath: '/workspace/repo-a', path: '/workspace/repo-a' },
    inputBox: { value: '' },
    state: {
      indexChanges: [{ uri: { fsPath: '/workspace/repo-a/src/app.ts' }, status: 1 }],
      workingTreeChanges: [],
    },
    diff: vi.fn().mockResolvedValue(
      'diff --git a/src/auth/login.ts b/src/auth/login.ts\n' +
        'new file mode 100644\n' +
        '+++ b/src/auth/login.ts\n' +
        '+export function login() { return true; }\n'
    ),
    commit: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeContext(secretsInit: Record<string, string> = {}) {
  const storeMap = new Map<string, string>(Object.entries(secretsInit));
  return {
    subscriptions: [] as any[],
    secrets: {
      get: vi.fn(async (key: string) => storeMap.get(key)),
      store: vi.fn(async (key: string, val: string) => {
        storeMap.set(key, val);
      }),
      delete: vi.fn(async (key: string) => {
        storeMap.delete(key);
      }),
    },
  };
}

function setupConfig(values: Record<string, any> = {}) {
  getConfiguration.mockReturnValue({
    get: (key: string) => values[key],
  });
}

describe('VS Code Extension', () => {
  beforeEach(() => {
    commandsMap.clear();
    registeredViews.clear();
    vi.clearAllMocks();
    activeTextEditor = undefined;
    setupConfig({ provider: 'heuristic' });
  });

  it('activates inactive vscode.git extension before requesting Git API', async () => {
    const repo = makeRepo();
    const activateGit = vi.fn(async () => ({ getAPI: () => ({ repositories: [repo], getRepository: () => null }) }));
    getExtension.mockReturnValue({
      isActive: false,
      exports: undefined,
      activate: activateGit,
    });

    const { getGitAPI } = await import('../packages/vscode/src/git-provider.js');
    const api = await getGitAPI();

    expect(activateGit).toHaveBeenCalledTimes(1);
    expect(api?.repositories).toHaveLength(1);
  });

  it('prompts with QuickPick when multiple repositories are open without context', async () => {
    const repoA = makeRepo({ rootUri: { fsPath: '/repos/alpha', path: '/repos/alpha' } });
    const repoB = makeRepo({ rootUri: { fsPath: '/repos/beta', path: '/repos/beta' } });
    const gitApi = {
      repositories: [repoA, repoB],
      getRepository: () => null,
    };
    showQuickPick.mockResolvedValue({ label: 'beta', repo: repoB });

    const { getActiveRepository } = await import('../packages/vscode/src/git-provider.js');
    const picked = await getActiveRepository(gitApi as any);

    expect(showQuickPick).toHaveBeenCalledTimes(1);
    expect(picked).toBe(repoB);
  });

  it('registers conventionalize.setApiKey and stores secret in SecretStorage', async () => {
    const { activate } = await import('../packages/vscode/src/extension.js');
    const ctx = makeContext();
    activate(ctx as any);

    const setKeyCmd = commandsMap.get('conventionalize.setApiKey');
    expect(setKeyCmd).toBeTypeOf('function');

    showQuickPick.mockResolvedValue({ label: 'Google Gemini', keyName: 'conventionalize.geminiApiKey' });
    showInputBox.mockResolvedValue('AIza-secret-123');

    await setKeyCmd!();

    expect(ctx.secrets.store).toHaveBeenCalledWith('conventionalize.geminiApiKey', 'AIza-secret-123');
    expect(showInformationMessage).toHaveBeenCalled();
  });

  it('warns user with Set API Key action when gemini provider has no key and falls back to heuristic', async () => {
    const repo = makeRepo();
    getExtension.mockReturnValue({
      isActive: true,
      exports: { getAPI: () => ({ repositories: [repo], getRepository: () => repo }) },
    });
    setupConfig({ provider: 'gemini' });

    const { activate } = await import('../packages/vscode/src/extension.js');
    const ctx = makeContext();
    activate(ctx as any);

    await commandsMap.get('conventionalize.generate')!();

    expect(repo.inputBox.value).toBe('feat(auth): implement login functionality');
    expect(showWarningMessage).toHaveBeenCalledWith(
      expect.stringMatching(/api key/i),
      'Set API Key'
    );
  });

  it('applies defaultScope in claude mode with SecretStorage key and formats body before BREAKING CHANGE footer', async () => {
    const repo = makeRepo({
      diff: vi.fn().mockResolvedValue(
        'diff --git a/index.ts b/index.ts\n' +
          '+++ b/index.ts\n' +
          '+// BREAKING CHANGE: drop legacy v1 route\n' +
          '+export const v2 = true;\n'
      ),
    });
    getExtension.mockReturnValue({
      isActive: true,
      exports: { getAPI: () => ({ repositories: [repo], getRepository: () => repo }) },
    });
    setupConfig({
      provider: 'claude',
      defaultScope: 'api',
      includeBody: true,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          content: [{ type: 'text', text: 'feat!: switch to v2 route' }],
        }),
      })
    );

    const { activate } = await import('../packages/vscode/src/extension.js');
    const ctx = makeContext({ 'conventionalize.claudeApiKey': 'sk-ant-secret' });
    activate(ctx as any);

    await commandsMap.get('conventionalize.generate')!();

    expect(repo.inputBox.value).toContain('feat(api)!: switch to v2 route');
    const bodyIdx = repo.inputBox.value.indexOf('Changed 1 file(s)');
    const breakingIdx = repo.inputBox.value.indexOf('BREAKING CHANGE:');
    expect(bodyIdx).toBeGreaterThan(-1);
    expect(breakingIdx).toBeGreaterThan(bodyIdx);
    vi.unstubAllGlobals();
  });

  it('refuses to run generateAndCommit when nothing is staged', async () => {
    const repo = makeRepo({
      state: {
        indexChanges: [],
        workingTreeChanges: [{ uri: { fsPath: '/workspace/repo-a/src/app.ts' }, status: 1 }],
      },
    });
    getExtension.mockReturnValue({
      isActive: true,
      exports: { getAPI: () => ({ repositories: [repo], getRepository: () => repo }) },
    });

    const { activate } = await import('../packages/vscode/src/extension.js');
    const ctx = makeContext();
    activate(ctx as any);

    await commandsMap.get('conventionalize.generateAndCommit')!();

    expect(repo.commit).not.toHaveBeenCalled();
    expect(showWarningMessage).toHaveBeenCalledWith(expect.stringMatching(/staged/i));
  });

  it('logs fallbackReason and surfaces warning when Anthropic API returns an error', async () => {
    const repo = makeRepo();
    getExtension.mockReturnValue({
      isActive: true,
      exports: { getAPI: () => ({ repositories: [repo], getRepository: () => repo }) },
    });
    setupConfig({ provider: 'claude' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: '',
        text: async () => JSON.stringify({ error: { message: 'invalid x-api-key' } }),
      })
    );

    const { activate } = await import('../packages/vscode/src/extension.js');
    const ctx = makeContext({ 'conventionalize.claudeApiKey': 'sk-ant-bad' });
    activate(ctx as any);

    await commandsMap.get('conventionalize.generate')!();

    expect(repo.inputBox.value).toBe('feat(auth): implement login functionality');
    expect(showWarningMessage).toHaveBeenCalledWith(
      expect.stringMatching(/invalid x-api-key/i),
      'Set API Key'
    );
    expect(appendLine).toHaveBeenCalledWith(expect.stringMatching(/fallbackReason:.*invalid x-api-key/));
    vi.unstubAllGlobals();
  });

  it('reveals the Source Control view after populating the commit message box', async () => {
    const repo = makeRepo();
    getExtension.mockReturnValue({
      isActive: true,
      exports: { getAPI: () => ({ repositories: [repo], getRepository: () => repo }) },
    });

    const { activate } = await import('../packages/vscode/src/extension.js');
    const ctx = makeContext();
    activate(ctx as any);

    await commandsMap.get('conventionalize.generate')!();

    expect(executeCommand).toHaveBeenCalledWith('workbench.view.scm');
  });

  it('uses stable public SCM menus instead of proposed scm/inputBox in package.json', () => {
    const pkgPath = path.resolve(process.cwd(), 'packages/vscode/package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const menus = pkg.contributes?.menus || {};

    expect(menus['scm/inputBox']).toBeUndefined();
    expect(menus['scm/title']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: 'conventionalize.generate',
          group: 'navigation',
        }),
      ])
    );
    expect(menus['scm/resourceGroup/context']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: 'conventionalize.generate',
          group: 'inline',
        }),
      ])
    );
  });

  it('registers conventionalize.panel webview view and status bar item on activate', async () => {
    const { activate } = await import('../packages/vscode/src/extension.js');
    const ctx = makeContext();
    activate(ctx as any);

    expect(registerWebviewViewProvider).toHaveBeenCalledWith(
      'conventionalize.panel',
      expect.any(Object),
      expect.any(Object)
    );
    expect(createStatusBarItem).toHaveBeenCalledWith(1, 100);
  });

  it('declares workspaceContains:.git activation and contributes.views.scm webview in package.json', () => {
    const pkgPath = path.resolve(process.cwd(), 'packages/vscode/package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

    expect(pkg.activationEvents).toContain('workspaceContains:.git');
    expect(pkg.contributes?.views?.scm).toEqual([
      {
        type: 'webview',
        id: 'conventionalize.panel',
        name: 'Conventionalize',
      },
    ]);
  });

  it('syncs generated draft to the panel webview when conventionalize.generate runs', async () => {
    const repo = makeRepo();
    getExtension.mockReturnValue({
      isActive: true,
      exports: { getAPI: () => ({ repositories: [repo], getRepository: () => repo }) },
    });

    const { activate } = await import('../packages/vscode/src/extension.js');
    const ctx = makeContext();
    activate(ctx as any);

    const panelProvider = registeredViews.get('conventionalize.panel');
    expect(panelProvider).toBeDefined();

    const postMessage = vi.fn().mockResolvedValue(true);
    panelProvider.resolveWebviewView({
      webview: {
        options: {},
        cspSource: 'https://vscode-cdn.net',
        html: '',
        postMessage,
        onDidReceiveMessage: vi.fn(() => ({ dispose: vi.fn() })),
      },
      onDidDispose: vi.fn(() => ({ dispose: vi.fn() })),
    });

    await commandsMap.get('conventionalize.generate')!();

    expect(postMessage).toHaveBeenCalledWith({
      type: 'state',
      state: expect.objectContaining({
        commit: expect.objectContaining({
          subject: expect.stringContaining('login'),
        }),
      }),
    });
  });

  it('refreshes Status Bar when panel switches repository via switchRepo', async () => {
    const repoA = makeRepo({
      rootUri: { fsPath: '/repos/a', path: '/repos/a' },
      state: { indexChanges: [{ uri: { fsPath: '/repos/a/f.ts' }, status: 1 }], workingTreeChanges: [] },
    });
    const repoB = makeRepo({
      rootUri: { fsPath: '/repos/b', path: '/repos/b' },
      state: {
        indexChanges: [
          { uri: { fsPath: '/repos/b/1.ts' }, status: 1 },
          { uri: { fsPath: '/repos/b/2.ts' }, status: 1 },
          { uri: { fsPath: '/repos/b/3.ts' }, status: 1 },
        ],
        workingTreeChanges: [],
      },
    });
    getExtension.mockReturnValue({
      isActive: true,
      exports: { getAPI: () => ({ repositories: [repoA, repoB], getRepository: () => null }) },
    });

    const { activate } = await import('../packages/vscode/src/extension.js');
    const ctx = makeContext();
    activate(ctx as any);

    await new Promise((r) => setTimeout(r, 0));
    expect(statusBarItem.text).toBe('$(sparkle) Conventionalize (1 staged)');

    let msgHandler!: (msg: any) => Promise<void>;
    const panelProvider = registeredViews.get('conventionalize.panel');
    panelProvider.resolveWebviewView({
      webview: {
        options: {},
        cspSource: 'https://vscode-cdn.net',
        html: '',
        postMessage: vi.fn().mockResolvedValue(true),
        onDidReceiveMessage: vi.fn((cb: any) => {
          msgHandler = cb;
          return { dispose: vi.fn() };
        }),
      },
      onDidDispose: vi.fn(() => ({ dispose: vi.fn() })),
    });

    showQuickPick.mockResolvedValueOnce({ label: 'b', repo: repoB });
    await msgHandler({ type: 'switchRepo' });

    expect(statusBarItem.text).toBe('$(sparkle) Conventionalize (3 staged)');
  });

  it('prompts directly for Gemini key when setApiKey receives gemini provider and strips quotes/Bearer', async () => {
    const { activate } = await import('../packages/vscode/src/extension.js');
    const ctx = makeContext();
    activate(ctx as any);

    const setKeyCmd = commandsMap.get('conventionalize.setApiKey');
    showInputBox.mockResolvedValue('  "Bearer AIza-clean-token"  ');

    await setKeyCmd!('gemini');

    expect(showQuickPick).not.toHaveBeenCalled();
    expect(ctx.secrets.store).toHaveBeenCalledWith('conventionalize.geminiApiKey', 'AIza-clean-token');
  });

  it('syncs updated Settings API keys into SecretStorage and pulls live Gemini models into panel state', async () => {
    const repo = makeRepo();
    getExtension.mockReturnValue({
      isActive: true,
      exports: { getAPI: () => ({ repositories: [repo], getRepository: () => repo }) },
    });
    const configObj: Record<string, any> = { provider: 'gemini', geminiApiKey: '' };
    setupConfig(configObj);
    let configChangeHandler!: (e: any) => Promise<void>;
    onDidChangeConfiguration.mockImplementation((cb: any) => {
      configChangeHandler = cb;
      return { dispose: vi.fn() };
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          models: [
            { name: 'models/gemini-4-carbon', supportedGenerationMethods: ['generateContent'] },
          ],
        }),
      })
    );

    const { activate } = await import('../packages/vscode/src/extension.js');
    const ctx = makeContext({ 'conventionalize.geminiApiKey': 'old-bad-key' });
    activate(ctx as any);

    configObj.geminiApiKey = 'AIza-fresh-from-settings';
    await configChangeHandler({
      affectsConfiguration: (s: string) =>
        s === 'conventionalize' || s === 'conventionalize.geminiApiKey',
    });
    expect(ctx.secrets.store).toHaveBeenCalledWith('conventionalize.geminiApiKey', 'AIza-fresh-from-settings');

    const postMessage = vi.fn().mockResolvedValue(true);
    let msgHandler!: (msg: any) => Promise<void>;
    registeredViews.get('conventionalize.panel').resolveWebviewView({
      webview: {
        options: {},
        cspSource: 'https://vscode-cdn.net',
        html: '',
        postMessage,
        onDidReceiveMessage: vi.fn((cb: any) => {
          msgHandler = cb;
          return { dispose: vi.fn() };
        }),
      },
      onDidDispose: vi.fn(() => ({ dispose: vi.fn() })),
    });

    await msgHandler({ type: 'ready' });

    expect(postMessage).toHaveBeenCalledWith({
      type: 'state',
      state: expect.objectContaining({
        provider: 'gemini',
        modelsSource: 'live',
        availableModels: [
          expect.objectContaining({
            id: 'gemini-4-carbon',
          }),
        ],
      }),
    });
    vi.unstubAllGlobals();
  });
});
