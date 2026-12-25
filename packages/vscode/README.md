# Conventionalize for VS Code

Generates Conventional Commit headers (`feat(core): subject`) directly from your staged git diff with one click.

---

## How it works

1. Open **Source Control** (`Ctrl+Shift+G`) and stage your changes (`+` or `git add`).
2. Use the collapsible **Conventionalize** panel at the bottom of Source Control to switch engines (`Heuristic`, `Claude`, `ChatGPT`, `Gemini`), pick a live model, edit `type`/`scope`/`subject`/`body`, and preview the commit — or click the **Sparkle (`✨`)** icon / Status Bar button / `Ctrl+Alt+C` (`Cmd+Alt+C` on macOS) for one-step generation.
3. Click **Fill Commit Box** or **Commit** (or press `Ctrl+Enter` inside the Source Control **Message** box).

---

## AI & Offline modes

- **Offline Heuristics (default)**: Zero network calls, zero API keys. Classifies based on file paths, changed symbols, and diff hunks.
- **Offline Heuristics (default)**: Zero network calls, zero API keys. Classifies based on file paths, changed symbols, and diff hunks.
- **Claude / ChatGPT / Gemini**: Click **Set Key** in the panel (or run `Conventionalize: Set API Key` / set in VS Code Settings) to save your key in VS Code SecretStorage and automatically pull live available models for your account tier.

---

## Settings

Search for `conventionalize` in VS Code settings (`Ctrl+,`):

- `conventionalize.provider`: `heuristic`, `claude`, `openai` (ChatGPT), `gemini`.
- `conventionalize.model`: optional model override (leave blank for Auto or pick from live available models in the panel).
- `conventionalize.ticketPrefix`: optional ticket tag like `PROJ-123` (produces `feat(core): [PROJ-123] ...`).
- `conventionalize.defaultScope`: fallback scope if multiple directories are modified.
- `conventionalize.includeBody`: appends list of changed files and stats to the commit body.
- `conventionalize.autoCommit`: commits immediately after generation (off by default).

---

## License

MIT © akil4
