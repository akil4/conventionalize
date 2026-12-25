# conventionalize

Reads your staged git diff and writes your conventional commit message for you.

Works as a **VS Code extension** (one-click button in the commit box) and a **terminal CLI**.

---

## Why I made this

Most git commit tools either:
1. Make you answer 5 questions every single commit (`commitizen`, `git-cz`). Great in theory, annoying when you're committing 20 times a day.
2. Complain *after* you already wrote the message (`commitlint`, `husky`).

I wanted something in between: stage my changes, have it look at the actual diff, and suggest `type(scope): subject` in one step so I don't have to think about it.

---

## Usage

### In VS Code

1. Open **Source Control** (`Ctrl+Shift+G`) and stage your changes.
2. Use the **Conventionalize** panel inside Source Control to switch engines or tweak `type`/`scope`/`subject`/`body` live, or click the **Sparkle** icon / Status Bar button / `Ctrl+Alt+C` (`Cmd+Alt+C`).
3. Review in the panel or Source Control **Message** box and commit.

If you want an AI model to write the message, pick **Claude**, **ChatGPT**, or **Gemini** and enter your API key via **Set Key** (`Conventionalize: Set API Key`). Otherwise it uses fast local heuristics offline with zero keys needed.

### In the terminal

```bash
# run without installing
npx conventionalize

# or install globally
npm install -g conventionalize
```

Stage files, then run:

```bash
git add .
conventionalize
```

It looks like this:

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

#### Other handy CLI flags:

- `conventionalize --raw`: prints just the message to stdout (great for shell scripts or custom aliases).
- `conventionalize hook install`: writes a `.git/hooks/prepare-commit-msg` so standard `git commit` auto-suggests messages.

---

## How it works

When you run it, Conventionalize looks at the staged diff:

1. **Default (Heuristic)**: Runs locally. Parses file paths, touched extensions, test frameworks, and patch keywords (`fix`, `bug`, etc.) to infer type and scope. Instant, works offline, needs no keys.
2. **AI (Claude / ChatGPT / Gemini)**: If you prefer an LLM to read the diff and summarize the intent, set `provider` to `claude`, `openai` (ChatGPT), or `gemini`.

---

## Configuration

Settings live in `~/.gcairc` for the CLI, or VS Code settings (`Ctrl+,` -> search `conventionalize`):

```json
{
  "provider": "heuristic",
  "model": "",
  "ticketPrefix": "PROJ-123",
  "defaultScope": "core"
}
```

- `provider`: `heuristic`, `claude`, `openai` (ChatGPT), or `gemini`.
- `apiKey`: your Claude, ChatGPT, or Gemini API key (not needed for heuristic).
- `ticketPrefix`: automatically prepends Jira/Linear issue IDs (e.g. `[PROJ-123] feat: ...`).
- `defaultScope`: fallback scope when changes span multiple folders.

---

## Project structure

The repo is a minimal monorepo:

- `packages/core`: pure diff parser + heuristic classifier (no heavy dependencies).
- `packages/vscode`: the VS Code extension.
- `packages/cli`: the terminal tool.

### Building locally

```bash
git clone https://github.com/akil4/conventionalize.git
cd conventionalize
npm install
npm run build
npm test
```

To build the `.vsix` extension:

```bash
npm run package:vscode
```

---

## License

MIT © akil4
