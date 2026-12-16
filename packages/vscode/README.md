# Conventionalize for VS Code

Generates Conventional Commit headers (`feat(core): subject`) directly from your staged git diff with one click.

---

## How it works

1. Open **Source Control** (`Ctrl+Shift+G`) and stage your changes (`+` or `git add`).
2. Use the collapsible **Conventionalize** panel at the bottom of Source Control to switch engines (`Heuristic`, `Copilot`, `Gemini`, `OpenAI`), edit `type`/`scope`/`subject`/`body`, and preview the commit — or click the **Sparkle (`✨`)** icon / Status Bar button / `Ctrl+Alt+C` (`Cmd+Alt+C` on macOS) for one-step generation.
3. Click **Fill Commit Box** or **Commit** (or press `Ctrl+Enter` inside the Source Control **Message** box).

---

## AI & Offline modes

- **Offline Heuristics (default)**: Zero network calls, zero API keys. Classifies based on file paths, changed symbols, and diff hunks.
- **VS Code Language Models (`vscode.lm`)**: If you already use GitHub Copilot in VS Code, it will use your active Copilot model without needing extra API keys.
- **Gemini / OpenAI**: Run `Conventionalize: Set API Key` from the Command Palette (`Ctrl+Shift+P`) to save your Gemini or OpenAI key securely in VS Code SecretStorage.

---

## Settings

Search for `conventionalize` in VS Code settings (`Ctrl+,`):

- `conventionalize.provider`: `heuristic`, `vscode-lm`, `gemini`, `openai`.
- `conventionalize.ticketPrefix`: optional ticket tag like `PROJ-123` (produces `feat(core): [PROJ-123] ...`).
- `conventionalize.defaultScope`: fallback scope if multiple directories are modified.
- `conventionalize.includeBody`: appends list of changed files and stats to the commit body.
- `conventionalize.autoCommit`: commits immediately after generation (off by default).

---

## License

MIT © akil4
