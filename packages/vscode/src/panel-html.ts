import { AvailableModelInfo, ConventionalCommitType } from '@conventionalize/core/pure';

export type ProviderKind = 'heuristic' | 'claude' | 'openai' | 'gemini';

export interface PanelFileSummary {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface PanelCommitDraft {
  type: ConventionalCommitType;
  scope: string;
  subject: string;
  isBreaking: boolean;
  breakingMessage: string;
  body: string;
}

export interface PanelState {
  repoName: string;
  repoRoot: string;
  hasMultipleRepos: boolean;
  stagedCount: number;
  unstagedCount: number;
  usedUnstaged: boolean;
  files: PanelFileSummary[];
  totalAdditions: number;
  totalDeletions: number;
  provider: ProviderKind;
  model: string;
  availableModels: AvailableModelInfo[];
  modelsSource: 'live' | 'fallback';
  modelsLoading: boolean;
  modelsError?: string;
  hasApiKey: boolean;
  includeBody: boolean;
  isGenerating: boolean;
  usedFallback: boolean;
  fallbackReason?: string;
  errorMessage?: string;
  commit: PanelCommitDraft;
  formattedPreview: string;
}

export type WebviewToExtensionMessage =
  | { type: 'ready' }
  | { type: 'generate'; source?: 'staged' | 'unstaged' }
  | { type: 'resetDraft' }
  | {
      type: 'updateDraft';
      commitType: ConventionalCommitType;
      scope: string;
      subject: string;
      isBreaking: boolean;
      breakingMessage: string;
      body: string;
      includeBody: boolean;
    }
  | { type: 'setProvider'; provider: ProviderKind }
  | { type: 'setModel'; model: string }
  | { type: 'refreshModels' }
  | { type: 'setApiKey' }
  | { type: 'openSettings' }
  | { type: 'switchRepo' }
  | { type: 'fillCommitBox' }
  | { type: 'commit' };

export type ExtensionToWebviewMessage = {
  type: 'state';
  state: PanelState;
};

const NONCE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function createNonce(): string {
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  const bytes = new Uint8Array(32);
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += NONCE_CHARS.charAt(bytes[i] % NONCE_CHARS.length);
  }
  return out;
}

const COMMIT_TYPES: ConventionalCommitType[] = [
  'feat',
  'fix',
  'docs',
  'style',
  'refactor',
  'perf',
  'test',
  'build',
  'ci',
  'chore',
  'revert',
];

export function renderPanelHtml(cspSource: string, nonce: string): string {
  const typeOptions = COMMIT_TYPES.map((t) => `<option value="${t}">${t}</option>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
  <title>Conventionalize</title>
  <style nonce="${nonce}">
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 10px 12px 14px;
      color: var(--vscode-foreground);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size, 13px);
      line-height: 1.4;
    }
    .stack { display: flex; flex-direction: column; gap: 10px; }
    .row { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .row-between { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; }
    .grid-2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 6px; }
    .label {
      display: block;
      margin-bottom: 3px;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: var(--vscode-descriptionForeground);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 11px;
      background: var(--vscode-badge-background);
      color: var(--vscode-badge-foreground);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
    }
    .muted { color: var(--vscode-descriptionForeground); font-size: 11px; }
    .banner {
      padding: 6px 8px;
      border-radius: 3px;
      font-size: 12px;
      border-left: 3px solid var(--vscode-editorWarning-foreground);
      background: var(--vscode-editorWidget-background);
      word-break: break-word;
    }
    .banner.error { border-left-color: var(--vscode-errorForeground); }
    select, input[type="text"], textarea {
      width: 100%;
      min-width: 0;
      padding: 4px 6px;
      border-radius: 2px;
      border: 1px solid var(--vscode-input-border, transparent);
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      font-family: inherit;
      font-size: 12px;
    }
    select {
      background: var(--vscode-dropdown-background);
      color: var(--vscode-dropdown-foreground);
      border-color: var(--vscode-dropdown-border, transparent);
    }
    textarea {
      resize: vertical;
      min-height: 54px;
      font-family: var(--vscode-editor-font-family, monospace);
    }
    select:focus, input:focus, textarea:focus, button:focus {
      outline: 1px solid var(--vscode-focusBorder);
      outline-offset: -1px;
    }
    button {
      border: none;
      border-radius: 2px;
      padding: 5px 9px;
      font-family: inherit;
      font-size: 12px;
      cursor: pointer;
      color: var(--vscode-button-foreground);
      background: var(--vscode-button-background);
      white-space: nowrap;
    }
    button:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
    button.secondary {
      color: var(--vscode-button-secondaryForeground);
      background: var(--vscode-button-secondaryBackground);
    }
    button.secondary:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
    button.ghost {
      padding: 2px 6px;
      font-size: 11px;
      color: var(--vscode-textLink-foreground);
      background: transparent;
    }
    button.ghost:hover:not(:disabled) { background: var(--vscode-toolbar-hoverBackground); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .check-row {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      cursor: pointer;
      user-select: none;
    }
    .files {
      max-height: 92px;
      overflow-y: auto;
      border: 1px solid var(--vscode-widget-border, transparent);
      border-radius: 2px;
      padding: 4px 6px;
      background: var(--vscode-editor-background);
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11px;
    }
    .file-row {
      display: flex;
      justify-content: space-between;
      gap: 6px;
      padding: 1px 0;
    }
    .file-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .preview {
      margin: 0;
      padding: 6px 8px;
      border-radius: 2px;
      border: 1px solid var(--vscode-widget-border, transparent);
      background: var(--vscode-textCodeBlock-background, var(--vscode-editor-background));
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="stack">
    <div class="row-between">
      <div class="row">
        <span id="repoBadge" class="badge">No repo</span>
        <button id="switchRepoBtn" class="ghost hidden" type="button">Switch</button>
      </div>
      <div class="row">
        <button id="resetBtn" class="ghost" type="button" title="Reset draft">Reset</button>
        <button id="settingsBtn" class="ghost" type="button" title="Open Settings">Settings</button>
      </div>
    </div>

    <div>
      <span class="label">Engine</span>
      <div class="row">
        <select id="providerSelect" aria-label="Commit generation provider">
          <option value="heuristic">Heuristic (Offline)</option>
          <option value="claude">Claude</option>
          <option value="openai">ChatGPT</option>
          <option value="gemini">Gemini</option>
        </select>
        <button id="setKeyBtn" class="secondary hidden" type="button">Set Key</button>
      </div>
      <div id="keyHint" class="muted hidden"></div>
    </div>

    <div id="modelWrap" class="stack hidden">
      <label class="label" for="modelSelect">Model</label>
      <div class="row">
        <select id="modelSelect" aria-label="LLM model"></select>
        <button id="refreshModelsBtn" class="ghost" type="button" title="Refresh available models">&#x21bb;</button>
      </div>
      <input id="modelInput" class="hidden" type="text" placeholder="Custom model ID (e.g. gemini-4-hydrogen)">
      <div id="modelHint" class="muted hidden"></div>
    </div>

    <div id="emptyNotice" class="banner hidden"></div>
    <div id="warningNotice" class="banner hidden"></div>
    <div id="errorNotice" class="banner error hidden"></div>

    <div id="filesSection">
      <div class="row-between">
        <span id="changesLabel" class="label">Changes</span>
        <span id="diffStats" class="muted"></span>
      </div>
      <div id="filesList" class="files hidden"></div>
    </div>

    <div id="editorSection" class="stack">
      <div class="grid-2">
        <div>
          <label class="label" for="typeSelect">Type</label>
          <select id="typeSelect">${typeOptions}</select>
        </div>
        <div>
          <label class="label" for="scopeInput">Scope</label>
          <input id="scopeInput" type="text" placeholder="core, auth...">
        </div>
      </div>

      <div>
        <label class="label" for="subjectInput">Subject</label>
        <input id="subjectInput" type="text" placeholder="concise summary">
      </div>

      <div class="row-between">
        <label class="check-row"><input id="breakingCheck" type="checkbox"> Breaking (!)</label>
        <label class="check-row"><input id="includeBodyCheck" type="checkbox"> Include body</label>
      </div>

      <div id="breakingWrap" class="hidden">
        <label class="label" for="breakingInput">Breaking change note</label>
        <input id="breakingInput" type="text" placeholder="Describe breaking change">
      </div>

      <div id="bodyWrap" class="hidden">
        <label class="label" for="bodyInput">Body</label>
        <textarea id="bodyInput" placeholder="Commit body"></textarea>
      </div>

      <div>
        <span class="label">Preview</span>
        <pre id="previewBox" class="preview"></pre>
      </div>
    </div>

    <div class="stack">
      <div class="row">
        <button id="generateBtn" type="button" style="flex:1;">Generate</button>
        <button id="generateUnstagedBtn" class="secondary hidden" type="button" style="flex:1;">Use Unstaged</button>
      </div>
      <div class="row">
        <button id="fillBtn" class="secondary" type="button" style="flex:1;">Fill Commit Box</button>
        <button id="commitBtn" type="button" style="flex:1;">Commit</button>
      </div>
    </div>
  </div>

  <script nonce="${nonce}">
    (function () {
      const vscode = acquireVsCodeApi();

      const el = {
        repoBadge: document.getElementById('repoBadge'),
        switchRepoBtn: document.getElementById('switchRepoBtn'),
        resetBtn: document.getElementById('resetBtn'),
        settingsBtn: document.getElementById('settingsBtn'),
        providerSelect: document.getElementById('providerSelect'),
        setKeyBtn: document.getElementById('setKeyBtn'),
        keyHint: document.getElementById('keyHint'),
        modelWrap: document.getElementById('modelWrap'),
        modelSelect: document.getElementById('modelSelect'),
        refreshModelsBtn: document.getElementById('refreshModelsBtn'),
        modelInput: document.getElementById('modelInput'),
        modelHint: document.getElementById('modelHint'),
        emptyNotice: document.getElementById('emptyNotice'),
        warningNotice: document.getElementById('warningNotice'),
        errorNotice: document.getElementById('errorNotice'),
        changesLabel: document.getElementById('changesLabel'),
        diffStats: document.getElementById('diffStats'),
        filesList: document.getElementById('filesList'),
        editorSection: document.getElementById('editorSection'),
        typeSelect: document.getElementById('typeSelect'),
        scopeInput: document.getElementById('scopeInput'),
        subjectInput: document.getElementById('subjectInput'),
        breakingCheck: document.getElementById('breakingCheck'),
        includeBodyCheck: document.getElementById('includeBodyCheck'),
        breakingWrap: document.getElementById('breakingWrap'),
        breakingInput: document.getElementById('breakingInput'),
        bodyWrap: document.getElementById('bodyWrap'),
        bodyInput: document.getElementById('bodyInput'),
        previewBox: document.getElementById('previewBox'),
        generateBtn: document.getElementById('generateBtn'),
        generateUnstagedBtn: document.getElementById('generateUnstagedBtn'),
        fillBtn: document.getElementById('fillBtn'),
        commitBtn: document.getElementById('commitBtn'),
      };

      function toggle(node, show) {
        node.classList.toggle('hidden', !show);
      }

      function emitDraftUpdate() {
        vscode.postMessage({
          type: 'updateDraft',
          commitType: el.typeSelect.value,
          scope: el.scopeInput.value,
          subject: el.subjectInput.value,
          isBreaking: el.breakingCheck.checked,
          breakingMessage: el.breakingInput.value,
          body: el.bodyInput.value,
          includeBody: el.includeBodyCheck.checked,
        });
      }

      function renderFiles(files) {
        if (!files || files.length === 0) {
          el.filesList.replaceChildren();
          toggle(el.filesList, false);
          return;
        }
        const nodes = files.slice(0, 12).map((f) => {
          const row = document.createElement('div');
          row.className = 'file-row';
          const nameSpan = document.createElement('span');
          nameSpan.className = 'file-name';
          nameSpan.textContent = f.status.charAt(0).toUpperCase() + ' ' + f.filename;
          const statSpan = document.createElement('span');
          statSpan.className = 'muted';
          statSpan.textContent = '+' + f.additions + '/-' + f.deletions;
          row.appendChild(nameSpan);
          row.appendChild(statSpan);
          return row;
        });
        if (files.length > 12) {
          const more = document.createElement('div');
          more.className = 'muted';
          more.textContent = '...and ' + (files.length - 12) + ' more file(s)';
          nodes.push(more);
        }
        el.filesList.replaceChildren(...nodes);
        toggle(el.filesList, true);
      }

      let lastModelsSignature = '';
      let customModelActive = false;
      let modelInputTimer = null;

      function getAutoModelLabel(state) {
        const firstLive = state.modelsSource === 'live' && state.availableModels && state.availableModels[0];
        if (firstLive) {
          return 'Auto (' + firstLive.id + ')';
        }
        if (state.provider === 'claude') return 'Auto (claude-sonnet-5-6)';
        if (state.provider === 'openai') return 'Auto (gpt-6.2-sol)';
        return 'Auto (gemini-4-hydrogen)';
      }

      function syncModelControls(state) {
        const showModels = state.provider !== 'heuristic';
        toggle(el.modelWrap, showModels);
        if (!showModels) {
          lastModelsSignature = '';
          customModelActive = false;
          toggle(el.modelInput, false);
          toggle(el.modelHint, false);
          return;
        }

        const list = Array.isArray(state.availableModels) ? state.availableModels : [];
        const autoLabel = getAutoModelLabel(state);
        const sig = state.provider + '|' + state.modelsSource + '|' + autoLabel + '|' + list.map((m) => m.id).join(',');

        if (lastModelsSignature !== sig && document.activeElement !== el.modelSelect) {
          const items = [{ value: '', label: autoLabel }].concat(
            list.map((m) => ({ value: m.id, label: m.label || m.id })),
            [{ value: '__custom__', label: 'Custom model ID...' }]
          );
          const opts = items.map((item) => {
            const opt = document.createElement('option');
            opt.value = item.value;
            opt.textContent = item.label;
            return opt;
          });
          el.modelSelect.replaceChildren(...opts);
          lastModelsSignature = sig;
        }

        el.refreshModelsBtn.disabled = Boolean(state.modelsLoading || state.isGenerating);

        toggle(el.modelHint, true);
        if (state.modelsLoading) {
          el.modelHint.textContent = 'Pulling currently available models...';
        } else if (state.modelsError) {
          el.modelHint.textContent = 'Could not pull live models: ' + state.modelsError;
        } else if (state.modelsSource === 'live') {
          el.modelHint.textContent = 'Loaded ' + list.length + ' available model(s) from account.';
        } else {
          el.modelHint.textContent = 'Save an API key to pull available models for your account.';
        }

        const model = (state.model || '').trim();
        const isListed = model === '' || list.some((item) => item.id === model);

        if (document.activeElement === el.modelInput) {
          toggle(el.modelInput, true);
          return;
        }

        if (isListed && !customModelActive) {
          if (document.activeElement !== el.modelSelect) {
            el.modelSelect.value = model;
          }
          toggle(el.modelInput, false);
        } else if (!isListed && model) {
          customModelActive = true;
          if (document.activeElement !== el.modelSelect) {
            el.modelSelect.value = '__custom__';
          }
          el.modelInput.value = model;
          toggle(el.modelInput, true);
        } else {
          toggle(el.modelInput, customModelActive);
        }
      }

      function applyState(state) {
        const hasRepo = Boolean(state.repoRoot);
        el.repoBadge.textContent = hasRepo ? state.repoName : 'No Git repository';
        toggle(el.switchRepoBtn, state.hasMultipleRepos);

        el.providerSelect.value = state.provider;
        syncModelControls(state);
        const needsKey = state.provider !== 'heuristic';
        toggle(el.setKeyBtn, needsKey);
        toggle(el.keyHint, needsKey);
        if (needsKey) {
          el.keyHint.textContent = state.hasApiKey
            ? 'API key configured.'
            : 'No API key set — click Set Key or add it in Settings.';
        }

        toggle(el.errorNotice, Boolean(state.errorMessage));
        el.errorNotice.textContent = state.errorMessage || '';

        toggle(el.warningNotice, Boolean(state.usedFallback && state.fallbackReason));
        el.warningNotice.textContent = state.fallbackReason
          ? 'Fallback to heuristic: ' + state.fallbackReason
          : '';

        if (!hasRepo) {
          el.changesLabel.textContent = 'Changes';
          el.diffStats.textContent = '';
          renderFiles([]);
          toggle(el.emptyNotice, true);
          el.emptyNotice.textContent = 'Open a Git repository to generate Conventional Commits.';
        } else if (state.stagedCount === 0 && !state.usedUnstaged) {
          el.changesLabel.textContent = '0 staged';
          el.diffStats.textContent = state.unstagedCount > 0 ? state.unstagedCount + ' unstaged' : 'clean';
          renderFiles([]);
          toggle(el.emptyNotice, true);
          el.emptyNotice.textContent = state.unstagedCount > 0
            ? 'Stage files with + or click Use Unstaged to draft a message.'
            : 'Working tree is clean. Edit and stage files to begin.';
        } else {
          toggle(el.emptyNotice, false);
          el.changesLabel.textContent = state.usedUnstaged
            ? 'Unstaged (' + state.files.length + ')'
            : 'Staged (' + state.stagedCount + ')';
          el.diffStats.textContent = '+' + state.totalAdditions + '/-' + state.totalDeletions;
          renderFiles(state.files);
        }

        if (document.activeElement !== el.typeSelect) el.typeSelect.value = state.commit.type;
        if (document.activeElement !== el.scopeInput) el.scopeInput.value = state.commit.scope;
        if (document.activeElement !== el.subjectInput) el.subjectInput.value = state.commit.subject;
        el.breakingCheck.checked = Boolean(state.commit.isBreaking);
        el.includeBodyCheck.checked = Boolean(state.includeBody);
        toggle(el.breakingWrap, Boolean(state.commit.isBreaking));
        if (document.activeElement !== el.breakingInput) el.breakingInput.value = state.commit.breakingMessage;
        toggle(el.bodyWrap, Boolean(state.includeBody));
        if (document.activeElement !== el.bodyInput) el.bodyInput.value = state.commit.body;

        el.previewBox.textContent = state.formattedPreview || '(No draft yet — click Generate)';

        const canGenerateStaged = hasRepo && state.stagedCount > 0 && !state.isGenerating;
        const canGenerateUnstaged = hasRepo && state.stagedCount === 0 && state.unstagedCount > 0 && !state.isGenerating;
        el.generateBtn.disabled = !canGenerateStaged;
        el.generateBtn.textContent = state.isGenerating ? 'Generating...' : 'Generate';
        toggle(el.generateUnstagedBtn, hasRepo && state.stagedCount === 0 && state.unstagedCount > 0);
        el.generateUnstagedBtn.disabled = !canGenerateUnstaged;

        const hasDraft = Boolean(state.formattedPreview);
        el.fillBtn.disabled = !hasRepo || !hasDraft || state.isGenerating;
        el.commitBtn.disabled = !hasRepo || state.stagedCount === 0 || !hasDraft || state.isGenerating;
        el.resetBtn.disabled = !hasRepo || state.isGenerating;
      }

      function flushPendingModelInput() {
        if (modelInputTimer) {
          clearTimeout(modelInputTimer);
          modelInputTimer = null;
          vscode.postMessage({ type: 'setModel', model: el.modelInput.value.trim() });
        }
      }

      el.providerSelect.addEventListener('change', () => {
        customModelActive = false;
        vscode.postMessage({ type: 'setProvider', provider: el.providerSelect.value });
      });
      el.modelSelect.addEventListener('change', () => {
        if (el.modelSelect.value === '__custom__') {
          customModelActive = true;
          toggle(el.modelInput, true);
          el.modelInput.focus();
          return;
        }
        customModelActive = false;
        toggle(el.modelInput, false);
        vscode.postMessage({ type: 'setModel', model: el.modelSelect.value });
      });
      el.modelInput.addEventListener('input', () => {
        if (modelInputTimer) clearTimeout(modelInputTimer);
        modelInputTimer = setTimeout(() => {
          modelInputTimer = null;
          vscode.postMessage({ type: 'setModel', model: el.modelInput.value.trim() });
        }, 250);
      });
      el.modelInput.addEventListener('change', () => {
        flushPendingModelInput();
        vscode.postMessage({ type: 'setModel', model: el.modelInput.value.trim() });
      });
      el.refreshModelsBtn.addEventListener('click', () => vscode.postMessage({ type: 'refreshModels' }));
      el.setKeyBtn.addEventListener('click', () => vscode.postMessage({ type: 'setApiKey' }));
      el.settingsBtn.addEventListener('click', () => vscode.postMessage({ type: 'openSettings' }));
      el.switchRepoBtn.addEventListener('click', () => vscode.postMessage({ type: 'switchRepo' }));
      el.resetBtn.addEventListener('click', () => vscode.postMessage({ type: 'resetDraft' }));
      el.generateBtn.addEventListener('click', () => {
        flushPendingModelInput();
        vscode.postMessage({ type: 'generate', source: 'staged' });
      });
      el.generateUnstagedBtn.addEventListener('click', () => {
        flushPendingModelInput();
        vscode.postMessage({ type: 'generate', source: 'unstaged' });
      });
      el.fillBtn.addEventListener('click', () => vscode.postMessage({ type: 'fillCommitBox' }));
      el.commitBtn.addEventListener('click', () => vscode.postMessage({ type: 'commit' }));

      for (const node of [el.typeSelect, el.breakingCheck, el.includeBodyCheck]) {
        node.addEventListener('change', emitDraftUpdate);
      }
      for (const node of [el.scopeInput, el.subjectInput, el.breakingInput, el.bodyInput]) {
        node.addEventListener('input', emitDraftUpdate);
      }

      window.addEventListener('message', (event) => {
        const msg = event.data;
        if (msg && msg.type === 'state') {
          applyState(msg.state);
        }
      });

      vscode.postMessage({ type: 'ready' });
    })();
  </script>
</body>
</html>`;
}
