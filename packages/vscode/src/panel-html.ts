import { ConventionalCommitType } from '@conventionalize/core/pure';

export type ProviderKind = 'heuristic' | 'vscode-lm' | 'gemini' | 'openai';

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
          <option value="vscode-lm">VS Code LM (Copilot)</option>
          <option value="gemini">Google Gemini</option>
          <option value="openai">OpenAI</option>
        </select>
        <button id="setKeyBtn" class="secondary hidden" type="button">Set Key</button>
      </div>
      <div id="keyHint" class="muted hidden"></div>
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

      function applyState(state) {
        const hasRepo = Boolean(state.repoRoot);
        el.repoBadge.textContent = hasRepo ? state.repoName : 'No Git repository';
        toggle(el.switchRepoBtn, state.hasMultipleRepos);

        el.providerSelect.value = state.provider;
        const needsKey = state.provider === 'gemini' || state.provider === 'openai';
        toggle(el.setKeyBtn, needsKey);
        toggle(el.keyHint, needsKey);
        if (needsKey) {
          el.keyHint.textContent = state.hasApiKey
            ? 'API key configured in SecretStorage.'
            : 'No API key set — Generate will use heuristic fallback.';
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

      el.providerSelect.addEventListener('change', () => {
        vscode.postMessage({ type: 'setProvider', provider: el.providerSelect.value });
      });
      el.setKeyBtn.addEventListener('click', () => vscode.postMessage({ type: 'setApiKey' }));
      el.settingsBtn.addEventListener('click', () => vscode.postMessage({ type: 'openSettings' }));
      el.switchRepoBtn.addEventListener('click', () => vscode.postMessage({ type: 'switchRepo' }));
      el.resetBtn.addEventListener('click', () => vscode.postMessage({ type: 'resetDraft' }));
      el.generateBtn.addEventListener('click', () => vscode.postMessage({ type: 'generate', source: 'staged' }));
      el.generateUnstagedBtn.addEventListener('click', () => vscode.postMessage({ type: 'generate', source: 'unstaged' }));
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
