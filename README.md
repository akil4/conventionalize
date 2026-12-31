# conventionalize

Conventionalize parses staged git diffs and generates Conventional Commit messages in VS Code and the terminal.

## Why this exists

Commit tools usually ask five interactive questions per commit, such as commitizen, or reject your message after you type it, such as commitlint. Conventionalize parses staged changes in git to suggest a complete commit header in one step.

## VS Code extension

1. Open Source Control with `Ctrl+Shift+G` and stage your changes.
2. Open the Conventionalize panel at the bottom of Source Control, select the sparkle icon in the Source Control title bar, click the status bar button, or press `Ctrl+Alt+C` on Windows and Linux and `Cmd+Alt+C` on macOS.
3. Edit the commit type, scope, subject, breaking note, or body in the panel, then select Fill Commit Box or Commit.

When nothing is staged, select Use Unstaged in the panel to draft from tracked working tree changes before staging.

### Engines and API keys

- **Offline heuristic.** Inspects modified file paths, file extensions, and added diff hunks with no network requests or API keys.
- **Claude.** Sends the diff to the Anthropic Messages endpoint with your API key and loads active Claude models from `/v1/models`.
- **ChatGPT.** Sends the diff to OpenAI Chat Completions with your API key and loads active chat models from `/v1/models`.
- **Gemini.** Sends the diff to Google Gemini `generateContent` with your API key and loads active text models from `/v1beta/models`.

Select Set Key in the panel, run `Conventionalize: Set API Key` from the Command Palette, or set a key in VS Code settings. Keys are saved in VS Code SecretStorage, and the model dropdown pulls active models available on your account tier.

## Terminal CLI

Run Conventionalize without installing it:

```bash
npx conventionalize
```

Install it globally to run `conventionalize` or `gcai` from any repository:

```bash
npm install -g conventionalize
```

Stage your changes and open the interactive prompt:

```bash
git add .
conventionalize
```

Example terminal output:

```text
conventionalize

Staged files (2):
  modified src/parser.ts (+15/-2)
  added    tests/parser.test.ts (+35/-0)

Suggested Commit Message:
  feat(core): implement git diff hunk parser and test suite

? Action:
  ❯ Commit change (git commit -m ...)
    Edit header (type, scope, description)
    Print commit text
    Cancel
```

CLI commands and flags:

- `conventionalize --raw` prints the formatted commit header to standard output for shell scripts.
- `conventionalize -u` scans tracked unstaged changes when no files are staged.
- `conventionalize hook install` installs a `prepare-commit-msg` git hook that populates commit templates during `git commit`.
- `conventionalize config` runs an interactive setup wizard that writes `~/.gcairc` and pulls live models for your provider and key.

## Configuration

CLI settings live in `~/.gcairc`, and extension settings live under `conventionalize` in VS Code settings:

```json
{
  "provider": "heuristic",
  "model": "",
  "ticketPrefix": "PROJ-123",
  "defaultScope": "core"
}
```

- `provider` selects `heuristic`, `claude`, `openai`, or `gemini`.
- `model` overrides the model ID, or stays empty to choose the top active model for your account.
- `apiKey` or per-provider `apiKeys` stores your Claude, ChatGPT, or Gemini key in `~/.gcairc`.
- `ticketPrefix` prepends a ticket tag such as `[PROJ-123]` before generated subjects.
- `defaultScope` supplies a fallback scope when changes span multiple folders.

## Project structure

The repository uses npm workspaces with three packages:

- `packages/core` holds the diff parser, heuristic classifier, and provider API clients.
- `packages/vscode` holds the VS Code Source Control panel, status bar controller, and extension manifest.
- `packages/cli` holds the interactive terminal runner and git hook installer.

### Build from source

```bash
git clone https://github.com/akil4/conventionalize.git
cd conventionalize
npm install
npm run build
npm test
```

Build the `.vsix` extension package:

```bash
npm run package:vscode
```

## License

MIT
