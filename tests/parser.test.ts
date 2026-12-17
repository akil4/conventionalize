import { describe, it, expect } from 'vitest';
import { parseGitDiff } from '@conventionalize/core';

describe('parseGitDiff', () => {
  it('returns empty parsed diff when raw diff is empty', () => {
    const result = parseGitDiff('');
    expect(result.files).toHaveLength(0);
    expect(result.totalAdditions).toBe(0);
    expect(result.totalDeletions).toBe(0);
    expect(result.changedFilesCount).toBe(0);
  });

  it('correctly parses diff with modified files', () => {
    const rawDiff = `diff --git a/src/index.ts b/src/index.ts
index 1234567..89abcde 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -1,3 +1,5 @@
 import fs from 'fs';
+import path from 'path';

 console.log('hello');
+console.log('world');
-console.log('old');
`;

    const result = parseGitDiff(rawDiff);
    expect(result.changedFilesCount).toBe(1);
    expect(result.files[0].filename).toBe('src/index.ts');
    expect(result.files[0].status).toBe('modified');
    expect(result.files[0].additions).toBe(2);
    expect(result.files[0].deletions).toBe(1);
    expect(result.totalAdditions).toBe(2);
    expect(result.totalDeletions).toBe(1);
  });

  it('correctly identifies newly added files', () => {
    const rawDiff = `diff --git a/src/utils/helpers.ts b/src/utils/helpers.ts
new file mode 100644
index 0000000..1234567
--- /dev/null
+++ b/src/utils/helpers.ts
@@ -0,0 +1,3 @@
+export function add(a: number, b: number) {
+  return a + b;
+}
`;

    const result = parseGitDiff(rawDiff);
    expect(result.changedFilesCount).toBe(1);
    expect(result.files[0].filename).toBe('src/utils/helpers.ts');
    expect(result.files[0].status).toBe('added');
    expect(result.files[0].additions).toBe(3);
    expect(result.files[0].deletions).toBe(0);
  });

  it('correctly identifies deleted files', () => {
    const rawDiff = `diff --git a/src/old.ts b/src/old.ts
deleted file mode 100644
index 1234567..0000000
--- a/src/old.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-const deprecated = true;
-export default deprecated;
`;

    const result = parseGitDiff(rawDiff);
    expect(result.changedFilesCount).toBe(1);
    expect(result.files[0].filename).toBe('src/old.ts');
    expect(result.files[0].status).toBe('deleted');
    expect(result.files[0].deletions).toBe(2);
  });

  it('parses filenames with spaces, quotes, and CRLF line endings', () => {
    const rawDiff =
      'diff --git a/src/my file.ts b/src/my file.ts\r\n' +
      'index 1234567..89abcde 100644\r\n' +
      '--- a/src/my file.ts\r\n' +
      '+++ b/src/my file.ts\r\n' +
      '@@ -1 +1,2 @@\r\n' +
      ' export const a = 1;\r\n' +
      '+export const b = 2;\r\n' +
      'diff --git "a/docs/user guide.md" "b/docs/user guide.md"\r\n' +
      'new file mode 100644\r\n' +
      '--- /dev/null\r\n' +
      '+++ "b/docs/user guide.md"\r\n' +
      '@@ -0,0 +1 @@\r\n' +
      '+# Guide\r\n';

    const result = parseGitDiff(rawDiff);
    expect(result.changedFilesCount).toBe(2);
    expect(result.files[0].filename).toBe('src/my file.ts');
    expect(result.files[1].filename).toBe('docs/user guide.md');
    expect(result.files[1].status).toBe('added');
  });

  it('parses renamed files using rename to header', () => {
    const rawDiff = `diff --git a/src/old name.ts b/src/new name.ts
similarity index 100%
rename from src/old name.ts
rename to src/new name.ts
`;
    const result = parseGitDiff(rawDiff);
    expect(result.changedFilesCount).toBe(1);
    expect(result.files[0].filename).toBe('src/new name.ts');
    expect(result.files[0].status).toBe('renamed');
  });

  it('counts hunk lines starting with +++ or --- without mistaking them for diff headers', () => {
    const rawDiff = `diff --git a/README.md b/README.md
index 1234567..89abcde 100644
--- a/README.md
+++ b/README.md
@@ -1,3 +1,3 @@
----
+---
+++counter;
`;
    const result = parseGitDiff(rawDiff);
    expect(result.changedFilesCount).toBe(1);
    expect(result.files[0].additions).toBe(2);
    expect(result.files[0].deletions).toBe(1);
  });
});
