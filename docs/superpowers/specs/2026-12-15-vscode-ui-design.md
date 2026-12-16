# Conventionalize VS Code UI Design

**Date:** 2026-12-15
**Package:** `packages/vscode` (`conventionalize-vscode`)
**Selected Approach:** Collapsible Source Control Webview View (`views.scm`) + Status Bar item

---

## 1. Intent & Why

Currently `conventionalize-vscode` (`1.0.1`) only surfaces small `$(sparkle)` toolbar icons in Source Control and writes a single generated string into `repo.inputBox.value`. Users have no persistent indicator showing staged status or active AI/heuristic provider, no visual way to switch providers or configure API keys without knowing Command Palette names, and no interactive way to edit commit `type`, `scope`, `subject`, `BREAKING CHANGE`, or `body` inside VS Code (unlike the CLI).

Adding a collapsible **Conventionalize** panel directly inside VS Code's Source Control sidebar alongside a persistent Status Bar shortcut makes the extension immediately discoverable and interactive without creating a separate Activity Bar container or breaking the 1-keystroke `Ctrl+Alt+C` flow.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Add a collapsible Webview View (`id: "conventionalize.panel"`) inside VS Code's built-in Source Control sidebar (`contributes.views.scm`).
- Add a Status Bar item (`vscode.StatusBarAlignment.Left`, priority `100`) displaying staged count / readiness and triggering `conventionalize.generate` on click.
- Provide an inline, theme-native editor inside the panel for:
  - Repository switcher (when multiple Git repositories are open) and file summary (`N staged`, `+additions/-deletions`, concise changed file list)
  - Provider selector (`heuristic`, `vscode-lm`, `gemini`, `openai`) + API key status indicator and `Set Key` button
  - Conventional Commit fields: `type` dropdown (all 11 `ConventionalCommitType` values), `scope` input, `subject` input, `Breaking change (!)` toggle + optional breaking change description input, `Include body` toggle (persisted to `conventionalize.includeBody`), and an editable multiline `body` textarea
  - Live formatted commit preview (`formatFullCommitMessage`)
  - Explicit actions: **Generate** (or **Generate from Unstaged** when `stagedCount === 0` and `unstagedCount > 0`), **Reset**, **Fill Commit Box** (syncs manual edits), and **Commit**
- Synchronize panel state automatically when Git repository state changes, VS Code settings change, API keys change, or `conventionalize.generate` runs via shortcut/toolbar/Status Bar.
- Keep strict Content Security Policy (per-render nonce, zero external network assets) and zero Node built-in dependencies inside `packages/vscode/dist/extension.js`.

### Non-Goals
- No separate Activity Bar icon or standalone custom view container.
- No chat UI, inline diff viewer, or file staging/unstaging controls (delegated to VS Code's built-in Git UI).
- No `~/.gcai/history.json` persistence from the VS Code extension (avoids Node `fs`/`os` imports).

### Anti-Goals
- **Never auto-invoke LLMs on repository changes:** When `provider` is `vscode-lm`, `gemini`, or `openai`, changing/staging files must only update file counts/status locally (plus optional local `parseGitDiff` body summary) and **never** send diffs to a model or external API unless the user explicitly clicks **Generate** (or runs `conventionalize.generate`).
- **Never expose secrets to the Webview:** Only pass `hasApiKey: boolean` to Webview state; API keys remain strictly inside `ExtensionContext.secrets` (or legacy settings) on the extension host.
- **Never commit with empty staging index:** **Commit** must be disabled/blocked whenever `stagedCount === 0`.

---

## 3. Constraints

- **VS Code Engine Floor:** `^1.90.0` using stable public APIs only (no proposed APIs).
- **Zero New Runtime Dependencies:** Built solely with `vscode` host APIs, `@conventionalize/core/pure`, and `esbuild` (`--external:vscode --format=cjs --platform=node`).
- **Narrow Sidebar Layout:** All controls inside `views.scm` must fit comfortably in a 240px–340px wide sidebar without horizontal overflow.
- **Activation Events:** Add `"workspaceContains:.git"` alongside VS Code's implicit `onCommand` / `onView:conventionalize.panel` activation so the Status Bar item appears automatically in Git workspaces without loading in non-Git windows.
- **Backwards Compatibility:** Existing commands (`conventionalize.generate`, `conventionalize.generateAndCommit`, `conventionalize.setApiKey`, `conventionalize.openSettings`), keybinding (`Ctrl+Alt+C` / `Cmd+Alt+C`), and `conventionalize.*` settings continue working identically.

---

## 4. Approaches Considered

1. **Status Bar + QuickPick Builder:** Minimal code, zero HTML, but forces sequential popup prompts for editing type, scope, subject, and breaking changes.
2. **Collapsible Source Control Webview View + Status Bar (Selected):** Visual, persistent inside Source Control where users already commit, allows simultaneous editing of commit fields + provider switching, and keeps 1-click/shortcut speed.
3. **Native SCM TreeView:** Avoids HTML/CSS, but editing text inputs still falls back to `showInputBox` popups.

---

## 5. Architecture & Component Boundaries

### 5.1 Manifest (`packages/vscode/package.json`)
- Add `"activationEvents": ["workspaceContains:.git"]`.
- Add `"contributes.views.scm"`:
  ```json
  [
    {
      "type": "webview",
      "id": "conventionalize.panel",
      "name": "Conventionalize"
    }
  ]
  ```
- Keep `"contributes.views"` unconditional (no `"when"` gate) so users always see a clear onboarding/empty state inside Source Control even before opening a repository or staging files.

### 5.2 Git Integration & Shared Repo Selection (`packages/vscode/src/git-provider.ts`)
- Extend `GitAPI` / `Repository` interfaces with `onDidOpenRepository`, `onDidCloseRepository`, and `state.onDidChange`.
- *(Builder call)* Maintain a single shared active-repository selection state (`selectedRepoRoot?: string`, plus `lastEditorRepoRoot?: string` to detect switching editors between repos):
  - Clicking **Switch Repo** sets `selectedRepoRoot` via `pickRepository(git)` QuickPick.
  - `window.onDidChangeActiveTextEditor` updates `selectedRepoRoot` only when the newly focused editor belongs to a *different* Git repository than `lastEditorRepoRoot`, so manual **Switch Repo** choices aren't immediately overwritten by the same editor while still following the user across repos when they open files in another repo.
  - Both `resolveRepositorySilent(git)` (Status Bar / panel passive updates) and `getActiveRepository(git, sourceControlArg?)` (toolbar / shortcut / Status Bar click) honor `selectedRepoRoot` first (after an explicit `sourceControlArg`), keeping Status Bar counts and command targets identical.

### 5.3 Shared Generation Service (`packages/vscode/src/extension.ts`)
- Extract `generateDraftForRepo(repo, options)` shared by `conventionalize.generate`, `conventionalize.generateAndCommit`, and `ConventionalizeViewProvider`:
  - Uses existing `resolveApiKey`, `generateWithProvider` (`heuristic`, `vscode-lm`, `gemini`, `openai`), `OutputChannel` logging, and `notifyFallback` behavior.
  - Returns `{ result: CommitGenerationResult, diff: ParsedDiff, usedStaged: boolean }` without mutating `repo.inputBox.value` or committing directly — callers decide side effects:
    - Command `conventionalize.generate`: writes `formatFullCommitMessage(commit, includeBody)` to `repo.inputBox.value`, reveals Source Control (`workbench.view.scm`), honors `conventionalize.autoCommit`, and syncs the draft to `ConventionalizeViewProvider`.
    - Command `conventionalize.generateAndCommit`: requires `stagedCount > 0`, writes `repo.inputBox.value`, commits immediately, and clears the repo draft.
    - Panel **Generate** (`source: 'staged' | 'unstaged'`): updates the panel's draft fields AND immediately populates `repo.inputBox.value`, **skipping `conventionalize.autoCommit`** so the user can review and edit fields in the panel first. Clicking **Fill Commit Box** re-syncs manual edits back into `repo.inputBox.value`.

### 5.4 Status Bar (`packages/vscode/src/status-bar.ts`)
- Creates a `vscode.StatusBarItem(vscode.StatusBarAlignment.Left, 100)` with `command = 'conventionalize.generate'`.
- Updates text & tooltip from `resolveRepositorySilent(git)` and `conventionalize.provider`:
  - No repo: `$(sparkle) Conventionalize` (tooltip: `"No active Git repository"`)
  - Staged > 0: `$(sparkle) Conventionalize (N staged)` (tooltip: `"Generate commit message (provider: <provider>)"`)
  - Staged == 0 & unstaged > 0: `$(sparkle) Conventionalize (0 staged)` (tooltip: `"No staged changes (M unstaged) — click to generate"`)
  - Clean tree: `$(sparkle) Conventionalize` (tooltip: `"Working tree clean"`)

### 5.5 Source Control Webview View (`packages/vscode/src/panel-provider.ts` & `panel-html.ts`)
- `ConventionalizeViewProvider implements vscode.WebviewViewProvider`:
  - Registers via `vscode.window.registerWebviewViewProvider('conventionalize.panel', provider, { webviewOptions: { retainContextWhenHidden: false } })`.
  - Listens to `git.onDidOpenRepository`, `git.onDidCloseRepository`, `repo.state.onDidChange` (debounced ~150ms), `window.onDidChangeActiveTextEditor`, and `workspace.onDidChangeConfiguration` (for `'conventionalize'`).
  - *(Builder call)* Stores drafts per repository in `Map<string, RepoDraftState>` (`commit`, `usedUnstaged`, `hasManualEdits`, `lastStagedCount`, `files`):
    - When `stagedCount > 0`: `files` displays staged changes (`repo.diff(true)` parsed via `parseGitDiff` locally). Under `provider === 'heuristic'` and `!hasManualEdits`, refreshes heuristic draft fields automatically (zero network/API cost). Under LLM providers, populates `body` with the local file summary if `!hasManualEdits` (so toggling `Include body` previews cleanly before generating) without invoking the LLM until **Generate** is clicked.
    - When `stagedCount === 0`:
      - If `lastStagedCount > 0` (e.g., user committed externally via VS Code's native SCM Commit button), clears that repo's `RepoDraftState` and `hasManualEdits` automatically.
      - Shows `0 staged (M unstaged)` when `unstagedCount > 0`, disables **Commit**, and surfaces a secondary **Generate from Unstaged** button (`generate({ source: 'unstaged' })`) while keeping `files` reflecting unstaged files only after that action sets `usedUnstaged = true`.
    - Clicking **Reset** clears `hasManualEdits` and re-runs heuristic draft (if staged + heuristic) or resets draft fields.
  - Typed postMessage protocol:
    - **Extension → Webview (`state`):** `PanelState` JSON (`repoName`, `repoRoot`, `hasMultipleRepos`, `stagedCount`, `unstagedCount`, `usedUnstaged`, `files`, `provider`, `hasApiKey`, `ticketPrefix`, `defaultScope`, `includeBody`, `isGenerating`, `usedFallback`, `fallbackReason`, `statusMessage`, `commit: { type, scope, subject, isBreaking, breakingMessage, body }`, `formattedPreview`).
    - **Webview → Extension:**
      - `ready`
      - `generate` (`{ source?: 'staged' | 'unstaged' }`)
      - `resetDraft`
      - `updateDraft` (`{ type, scope, subject, isBreaking, breakingMessage, body, includeBody }`) — updates draft `hasManualEdits = true` (preserving manual `body` edits across refreshes until **Generate** or **Reset**), persists `includeBody` to `conventionalize.includeBody` (`ConfigurationTarget.Global`) when changed, and recomputes `formattedPreview`
      - `setProvider` (`{ provider }`) — persists to `conventionalize.provider` (`ConfigurationTarget.Global`)
      - `setApiKey` — invokes `conventionalize.setApiKey` then refreshes `hasApiKey`
      - `openSettings` — invokes `conventionalize.openSettings`
      - `switchRepo` — runs `pickRepository`, sets `selectedRepoRoot`, refreshes panel and Status Bar
      - `fillCommitBox` — writes `formatFullCommitMessage(draft, includeBody)` to `repo.inputBox.value`
      - `commit` — verifies `repo.state.indexChanges.length > 0`, calls `repo.commit(formatted)`, clears `RepoDraftState`, refreshes state
- `panel-html.ts`:
  - Pure function `renderPanelHtml(cspSource: string, nonce: string): string`.
  - Uses VS Code CSS variables (`--vscode-*`) so Light, Dark, and High Contrast themes match natively.
  - Script communicates with extension host strictly via `acquireVsCodeApi().postMessage(...)` and renders updates safely using `textContent` / DOM updates (no `innerHTML` with untrusted diff filenames or commit text).

---

## 6. Left to the Builder

- Exact CSS spacing, button sizing, and breakpoints inside the 240px–340px panel.
- Exact debounce window tuning around `150ms` for `repo.state.onDidChange`.
- Exact error/status copy formatting inside the panel banner.
