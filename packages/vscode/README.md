# Conventionalize for VS Code

Conventionalize parses staged git diffs and generates Conventional Commit messages inside VS Code.

## Usage

1. Open Source Control with `Ctrl+Shift+G` and stage your changes.
2. Open the Conventionalize panel at the bottom of Source Control to pick an engine, select an active model, and edit the commit type, scope, subject, breaking note, or body.
3. Select Generate to update the draft and commit box, or select Fill Commit Box or Commit from the panel.

You can trigger generation from the sparkle icon in the Source Control title bar, the status bar button, or `Ctrl+Alt+C` on Windows and Linux and `Cmd+Alt+C` on macOS. If no files are staged, select Use Unstaged in the panel to draft from tracked working tree changes.

## Engines and API keys

- **Offline heuristic.** Inspects modified file paths, file extensions, and added diff hunks with no network requests or API keys.
- **Claude.** Sends the diff to the Anthropic Messages endpoint with your API key and loads active Claude models from `/v1/models`.
- **ChatGPT.** Sends the diff to OpenAI Chat Completions with your API key and loads active chat models from `/v1/models`.
- **Gemini.** Sends the diff to Google Gemini `generateContent` with your API key and loads active text models from `/v1beta/models`.

Select Set Key in the panel, run `Conventionalize: Set API Key` from the Command Palette, or paste a key in VS Code settings. Keys are saved in VS Code SecretStorage, and the model dropdown pulls active models available on your account tier.

## Settings

Search for `conventionalize` in VS Code settings:

- `conventionalize.provider` selects `heuristic`, `claude`, `openai`, or `gemini`.
- `conventionalize.model` overrides the model ID, or stays empty to choose the top active model returned for your account.
- `conventionalize.claudeApiKey` stores a fallback Claude API key.
- `conventionalize.openaiApiKey` stores a fallback ChatGPT API key.
- `conventionalize.geminiApiKey` stores a fallback Gemini API key.
- `conventionalize.ticketPrefix` prepends a ticket tag such as `[PROJ-123]` to generated subjects.
- `conventionalize.defaultScope` provides a fallback scope when changes span multiple folders.
- `conventionalize.includeBody` appends changed file counts and line statistics to the commit body.
- `conventionalize.autoCommit` runs `git commit` after generation when triggered from the Command Palette, title icon, or status bar button.
- `conventionalize.maxDiffChars` sets the maximum diff character count sent to an AI provider.

## License

MIT
