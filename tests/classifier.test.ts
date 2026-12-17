import { describe, it, expect } from 'vitest';
import { classifyDiff, inferScope, formatFullCommitMessage, parseGitDiff, ParsedDiff } from '@conventionalize/core';

describe('inferScope', () => {
  it('extracts folder name as scope from standard src structure', () => {
    expect(inferScope(['src/core/parser.ts'])).toBe('core');
    expect(inferScope(['src/utils/helpers.ts', 'src/utils/string.ts'])).toBe('utils');
  });

  it('extracts top-level module name for package files', () => {
    expect(inferScope(['packages/ui/Button.tsx'])).toBe('ui');
  });

  it('returns undefined if files span multiple unrelated scopes', () => {
    expect(inferScope(['src/core/parser.ts', 'src/cli/index.ts', 'docs/README.md'])).toBeUndefined();
  });
});

describe('classifyDiff', () => {
  it('classifies test files as test type', () => {
    const mockDiff: ParsedDiff = {
      files: [
        {
          filename: 'tests/parser.test.ts',
          status: 'added',
          additions: 20,
          deletions: 0,
          patch: '+++ b/tests/parser.test.ts\n+ describe("test", () => {})',
        },
      ],
      totalAdditions: 20,
      totalDeletions: 0,
      changedFilesCount: 1,
      rawDiff: '+++ b/tests/parser.test.ts\n+ describe("test", () => {})',
    };

    const commit = classifyDiff(mockDiff);
    expect(commit.type).toBe('test');
    expect(commit.formatted.startsWith('test')).toBe(true);
  });

  it('classifies documentation changes as docs type', () => {
    const mockDiff: ParsedDiff = {
      files: [
        {
          filename: 'README.md',
          status: 'modified',
          additions: 10,
          deletions: 2,
          patch: '+++ b/README.md\n+ # Documentation',
        },
      ],
      totalAdditions: 10,
      totalDeletions: 2,
      changedFilesCount: 1,
      rawDiff: '+++ b/README.md\n+ # Documentation',
    };

    const commit = classifyDiff(mockDiff);
    expect(commit.type).toBe('docs');
    expect(commit.formatted).toContain('docs:');
  });

  it('classifies bug fixes correctly', () => {
    const mockDiff: ParsedDiff = {
      files: [
        {
          filename: 'src/core/parser.ts',
          status: 'modified',
          additions: 5,
          deletions: 2,
          patch: '+++ b/src/core/parser.ts\n- if (err) throw err;\n+ if (err) return handleFix(err);',
        },
      ],
      totalAdditions: 5,
      totalDeletions: 2,
      changedFilesCount: 1,
      rawDiff: 'fix null pointer exception error in diff parser',
    };

    const commit = classifyDiff(mockDiff);
    expect(commit.type).toBe('fix');
    expect(commit.scope).toBe('core');
    expect(commit.formatted).toContain('fix(core):');
  });

  it('classifies new features when files are added', () => {
    const mockDiff: ParsedDiff = {
      files: [
        {
          filename: 'src/services/auth.ts',
          status: 'added',
          additions: 50,
          deletions: 0,
          patch: '+++ b/src/services/auth.ts\n+ export function loginUser() {}',
        },
      ],
      totalAdditions: 50,
      totalDeletions: 0,
      changedFilesCount: 1,
      rawDiff: 'add new login functionality and token validation',
    };

    const commit = classifyDiff(mockDiff);
    expect(commit.type).toBe('feat');
    expect(commit.scope).toBe('services');
  });

  it('detects breaking changes correctly', () => {
    const mockDiff: ParsedDiff = {
      files: [
        {
          filename: 'src/api.ts',
          status: 'modified',
          additions: 5,
          deletions: 10,
          patch: 'BREAKING CHANGE: remove deprecated v1 API endpoint',
        },
      ],
      totalAdditions: 5,
      totalDeletions: 10,
      changedFilesCount: 1,
      rawDiff: 'BREAKING CHANGE: remove deprecated v1 API endpoint',
    };

    const commit = classifyDiff(mockDiff);
    expect(commit.isBreaking).toBe(true);
    expect(commit.formatted).toContain('!');
    expect(commit.formatted).toContain('BREAKING CHANGE:');
  });

  it('does not misclassify added features containing prefix or standard Error handling as fix', () => {
    const mockDiff: ParsedDiff = {
      files: [
        {
          filename: 'src/auth/token.ts',
          status: 'added',
          additions: 10,
          deletions: 0,
          patch:
            'new file mode 100644\n' +
            '+++ b/src/auth/token.ts\n' +
            '+export function formatPrefix(prefix: string) {\n' +
            '+  if (!prefix) throw new Error("missing");\n' +
            '+  return prefix;\n' +
            '+}',
        },
      ],
      totalAdditions: 10,
      totalDeletions: 0,
      changedFilesCount: 1,
      rawDiff:
        'diff --git a/src/auth/token.ts b/src/auth/token.ts\n' +
        'new file mode 100644\n' +
        '+++ b/src/auth/token.ts\n' +
        '+export function formatPrefix(prefix: string) {\n' +
        '+  if (!prefix) throw new Error("missing");\n' +
        '+  return prefix;\n' +
        '+}',
    };

    const commit = classifyDiff(mockDiff);
    expect(commit.type).toBe('feat');
    expect(commit.scope).toBe('auth');
  });

  it('ignores unchanged context lines containing fix/test keywords when classifying real diffs', () => {
    const rawDiff =
      'diff --git a/src/api/client.ts b/src/api/client.ts\n' +
      '--- a/src/api/client.ts\n' +
      '+++ b/src/api/client.ts\n' +
      '@@ -1,4 +1,10 @@\n' +
      ' // TODO: fix timeout later, expect(client) to retry\n' +
      '+export function postEvent() {}\n' +
      '+export function getEvent() {}\n' +
      '+export function listEvents() {}\n';

    const mockDiff: ParsedDiff = {
      files: [
        {
          filename: 'src/api/client.ts',
          status: 'modified',
          additions: 3,
          deletions: 0,
          patch: rawDiff,
        },
      ],
      totalAdditions: 3,
      totalDeletions: 0,
      changedFilesCount: 1,
      rawDiff,
    };

    const commit = classifyDiff(mockDiff);
    expect(commit.type).toBe('feat');
    expect(commit.scope).toBe('api');
  });

  it('formats body before BREAKING CHANGE footer', () => {
    const mockDiff: ParsedDiff = {
      files: [
        {
          filename: 'src/api.ts',
          status: 'modified',
          additions: 5,
          deletions: 10,
          patch: '+// BREAKING CHANGE: drop v1 endpoint',
        },
      ],
      totalAdditions: 5,
      totalDeletions: 10,
      changedFilesCount: 1,
      rawDiff: '+// BREAKING CHANGE: drop v1 endpoint',
    };

    const commit = classifyDiff(mockDiff);
    const full = formatFullCommitMessage(commit, true);
    const bodyIdx = full.indexOf('Changed 1 file(s)');
    const breakingIdx = full.indexOf('BREAKING CHANGE:');
    expect(bodyIdx).toBeGreaterThan(-1);
    expect(breakingIdx).toBeGreaterThan(bodyIdx);
    expect(full.match(/BREAKING CHANGE:/g)).toHaveLength(1);
  });

  it('ignores test files when inferring scope alongside production package files', () => {
    expect(inferScope(['packages/core/src/classifier.ts', 'tests/classifier.test.ts'])).toBe('core');
    expect(inferScope(['.github/workflows/ci.yml'])).toBe('ci');
  });

  it('classifies markdown specs with prose assertions or breaking examples as docs without false !', () => {
    const rawDiff =
      'diff --git a/docs/superpowers/specs/design.md b/docs/superpowers/specs/design.md\n' +
      'new file mode 100644\n' +
      '--- /dev/null\n' +
      '+++ b/docs/superpowers/specs/design.md\n' +
      '@@ -0,0 +1,4 @@\n' +
      '+# Design\n' +
      '+Run it (or expect(x)) when breaking: boolean is set.\n' +
      '+BREAKING CHANGE: documented example only\n';
    const commit = classifyDiff(parseGitDiff(rawDiff));
    expect(commit.type).toBe('docs');
    expect(commit.scope).toBeUndefined();
    expect(commit.isBreaking).toBe(false);
    expect(commit.formatted).toBe('docs: add design.md documentation');
  });

  it('classifies mixed feature + test + manifest + readme commits as feat using primary source file', () => {
    const rawDiff =
      'diff --git a/README.md b/README.md\n' +
      '--- a/README.md\n' +
      '+++ b/README.md\n' +
      '@@ -1 +1,2 @@\n' +
      ' # App\n' +
      '+Panel docs\n' +
      'diff --git a/packages/vscode/package.json b/packages/vscode/package.json\n' +
      '--- a/packages/vscode/package.json\n' +
      '+++ b/packages/vscode/package.json\n' +
      '@@ -1 +1,2 @@\n' +
      ' {}\n' +
      '+// view entry\n' +
      'diff --git a/packages/vscode/src/panel.ts b/packages/vscode/src/panel.ts\n' +
      'new file mode 100644\n' +
      '--- /dev/null\n' +
      '+++ b/packages/vscode/src/panel.ts\n' +
      '@@ -0,0 +1,4 @@\n' +
      '+export const label = "Breaking:";\n' +
      '+export const state = { breaking: false };\n' +
      '+export function renderPanel() { return "ok"; }\n' +
      'diff --git a/tests/vscode-panel.test.ts b/tests/vscode-panel.test.ts\n' +
      'new file mode 100644\n' +
      '--- /dev/null\n' +
      '+++ b/tests/vscode-panel.test.ts\n' +
      '@@ -0,0 +1,4 @@\n' +
      '+describe("panel", () => {\n' +
      '+  it("renders", () => {\n' +
      '+    expect("BREAKING CHANGE:").toContain("BREAKING");\n' +
      '+  });\n' +
      '+});\n';

    const commit = classifyDiff(parseGitDiff(rawDiff));
    expect(commit.type).toBe('feat');
    expect(commit.scope).toBe('vscode');
    expect(commit.isBreaking).toBe(false);
    expect(commit.formatted).toBe('feat(vscode): implement panel functionality');
  });

  it('does not treat deleted code keywords as additions or trigger false breaking/fix/test', () => {
    const rawDiff =
      'diff --git a/src/legacy/old.ts b/src/legacy/old.ts\n' +
      'deleted file mode 100644\n' +
      '--- a/src/legacy/old.ts\n' +
      '+++ /dev/null\n' +
      '@@ -1,3 +0,0 @@\n' +
      '-// fix old bug\n' +
      '-expect(old).toBe(true);\n' +
      '-BREAKING CHANGE: old note\n';

    const commit = classifyDiff(parseGitDiff(rawDiff));
    expect(commit.type).toBe('refactor');
    expect(commit.scope).toBe('legacy');
    expect(commit.isBreaking).toBe(false);
    expect(commit.formatted).toBe('refactor(legacy): remove old.ts');
  });

  it('does not confuse source filenames containing docker or CSS position fixed with ci or fix', () => {
    const dockerSrc =
      'diff --git a/src/docker-client.ts b/src/docker-client.ts\n' +
      'new file mode 100644\n' +
      '--- /dev/null\n' +
      '+++ b/src/docker-client.ts\n' +
      '@@ -0,0 +1,2 @@\n' +
      '+export function connect() {}\n';
    expect(classifyDiff(parseGitDiff(dockerSrc)).type).toBe('feat');

    const cssRefactor =
      'diff --git a/src/ui/panel.ts b/src/ui/panel.ts\n' +
      '--- a/src/ui/panel.ts\n' +
      '+++ b/src/ui/panel.ts\n' +
      '@@ -1,2 +1,2 @@\n' +
      '-const style = "position: relative;";\n' +
      '+const style = "position: fixed;";\n';
    expect(classifyDiff(parseGitDiff(cssRefactor)).type).toBe('refactor');
  });

  it('classifies test + test-config edits as test and respects maxSummaryLength', () => {
    const testAndConfig =
      'diff --git a/tests/history.test.ts b/tests/history.test.ts\n' +
      '--- a/tests/history.test.ts\n' +
      '+++ b/tests/history.test.ts\n' +
      '@@ -1 +1 @@\n' +
      '-import { a } from "../src";\n' +
      '+import { a } from "@conventionalize/core";\n' +
      'diff --git a/vitest.config.ts b/vitest.config.ts\n' +
      '--- a/vitest.config.ts\n' +
      '+++ b/vitest.config.ts\n' +
      '@@ -1 +1,2 @@\n' +
      ' export default {};\n' +
      '+// alias updated\n';
    const commit = classifyDiff(parseGitDiff(testAndConfig), 'PROJ-12', 50);
    expect(commit.type).toBe('test');
    expect(commit.formatted.split('\n')[0].length).toBeLessThanOrEqual(50);
    expect(commit.subject.startsWith('[PROJ-12]')).toBe(true);
  });

  it('does not say "implement index functionality" when adding empty index.txt, index.html, style.css, and main.js', () => {
    const emptyFilesDiff =
      'diff --git a/index.html b/index.html\n' +
      'new file mode 100644\n' +
      'index 0000000..e69de29\n' +
      'diff --git a/index.txt b/index.txt\n' +
      'new file mode 100644\n' +
      'index 0000000..e69de29\n' +
      'diff --git a/main.js b/main.js\n' +
      'new file mode 100644\n' +
      'index 0000000..e69de29\n' +
      'diff --git a/style.css b/style.css\n' +
      'new file mode 100644\n' +
      'index 0000000..e69de29\n';

    const commit = classifyDiff(parseGitDiff(emptyFilesDiff));
    expect(commit.type).toBe('chore');
    expect(commit.subject).not.toContain('implement index');
    expect(commit.formatted).toBe('chore: add main.js, index.html, style.css, and index.txt');
  });

  it('lists starter web files clearly instead of "implement index functionality" when files have content', () => {
    const starterFilesDiff =
      'diff --git a/index.html b/index.html\n' +
      'new file mode 100644\n' +
      '--- /dev/null\n' +
      '+++ b/index.html\n' +
      '@@ -0,0 +1,5 @@\n' +
      '+<!DOCTYPE html>\n' +
      '+<html>\n' +
      '+<head><title>App</title></head>\n' +
      '+<body><div id="app"></div></body>\n' +
      '+</html>\n' +
      'diff --git a/index.txt b/index.txt\n' +
      'new file mode 100644\n' +
      '--- /dev/null\n' +
      '+++ b/index.txt\n' +
      '@@ -0,0 +1 @@\n' +
      '+notes\n' +
      'diff --git a/main.js b/main.js\n' +
      'new file mode 100644\n' +
      '--- /dev/null\n' +
      '+++ b/main.js\n' +
      '@@ -0,0 +1 @@\n' +
      '+console.log("ready");\n' +
      'diff --git a/style.css b/style.css\n' +
      'new file mode 100644\n' +
      '--- /dev/null\n' +
      '+++ b/style.css\n' +
      '@@ -0,0 +1,3 @@\n' +
      '+body {\n' +
      '+  margin: 0;\n' +
      '+}\n';

    const commit = classifyDiff(parseGitDiff(starterFilesDiff));
    expect(commit.type).toBe('feat');
    expect(commit.subject).not.toContain('implement index');
    expect(commit.formatted).toBe('feat: add main.js, index.html, style.css, and index.txt');
  });

  it('uses parent component directory name for nested index entrypoints and summarizes style additions', () => {
    const nestedIndexDiff =
      'diff --git a/src/components/Navbar/index.tsx b/src/components/Navbar/index.tsx\n' +
      'new file mode 100644\n' +
      '--- /dev/null\n' +
      '+++ b/src/components/Navbar/index.tsx\n' +
      '@@ -0,0 +1 @@\n' +
      '+export function Navbar() { return null; }\n';

    const nestedCommit = classifyDiff(parseGitDiff(nestedIndexDiff));
    expect(nestedCommit.type).toBe('feat');
    expect(nestedCommit.scope).toBe('components');
    expect(nestedCommit.formatted).toBe('feat(components): implement Navbar functionality');

    const addedCssDiff =
      'diff --git a/style.css b/style.css\n' +
      'new file mode 100644\n' +
      '--- /dev/null\n' +
      '+++ b/style.css\n' +
      '@@ -0,0 +1,3 @@\n' +
      '+body {\n' +
      '+  position: fixed;\n' +
      '+}\n';

    const styleCommit = classifyDiff(parseGitDiff(addedCssDiff));
    expect(styleCommit.type).toBe('style');
    expect(styleCommit.formatted).toBe('style: add style.css');
  });
});
