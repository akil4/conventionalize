import { FileDiff, ParsedDiff } from './types.js';

function unquoteGitPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
  return trimmed;
}

function stripDiffSidePrefix(rawPath: string, side: 'a' | 'b'): string {
  const unquoted = unquoteGitPath(rawPath);
  const prefix = `${side}/`;
  return unquoted.startsWith(prefix) ? unquoted.slice(prefix.length) : unquoted;
}

function extractFilename(lines: string[], headerLine: string): string {
  for (const line of lines) {
    if (line.startsWith('rename to ')) {
      return unquoteGitPath(line.slice('rename to '.length));
    }
  }

  for (const line of lines) {
    if (line.startsWith('+++ ') && !line.startsWith('+++ /dev/null')) {
      return stripDiffSidePrefix(line.slice(4), 'b');
    }
  }

  for (const line of lines) {
    if (line.startsWith('--- ') && !line.startsWith('--- /dev/null')) {
      return stripDiffSidePrefix(line.slice(4), 'a');
    }
  }

  const quotedPair = headerLine.match(/^"a\/(.+?)" "b\/(.+?)"$/);
  if (quotedPair) {
    return unquoteGitPath(`"${quotedPair[2]}"`);
  }

  const mid = Math.floor(headerLine.length / 2);
  if (headerLine.length > 4 && headerLine[mid] === ' ') {
    const left = headerLine.slice(0, mid);
    const right = headerLine.slice(mid + 1);
    if (left.startsWith('a/') && right.startsWith('b/') && left.slice(2) === right.slice(2)) {
      return left.slice(2);
    }
  }

  const fallbackMatch = headerLine.match(/a\/(.+) b\/(.+)/);
  if (fallbackMatch) {
    return unquoteGitPath(fallbackMatch[2]);
  }

  return unquoteGitPath(headerLine.split(' ').pop() || 'unknown');
}

export function parseGitDiff(rawDiff: string): ParsedDiff {
  if (!rawDiff || !rawDiff.trim()) {
    return {
      files: [],
      totalAdditions: 0,
      totalDeletions: 0,
      changedFilesCount: 0,
      rawDiff: '',
    };
  }

  const normalizedDiff = rawDiff.replace(/\r\n/g, '\n');
  const files: FileDiff[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  const rawFileDiffs = normalizedDiff.split(/^diff --git /m).filter(Boolean);

  for (const rawFileDiff of rawFileDiffs) {
    const lines = rawFileDiff.split('\n');
    const headerLine = lines[0] || '';
    const filename = extractFilename(lines, headerLine);

    let status: 'added' | 'modified' | 'deleted' | 'renamed' = 'modified';
    if (rawFileDiff.includes('new file mode')) {
      status = 'added';
    } else if (rawFileDiff.includes('deleted file mode')) {
      status = 'deleted';
    } else if (rawFileDiff.includes('similarity index') || lines.some((l) => l.startsWith('rename to '))) {
      status = 'renamed';
    }

    let additions = 0;
    let deletions = 0;
    const hasHunks = lines.some((l) => l.startsWith('@@ '));
    let inHunk = false;

    for (const line of lines) {
      if (hasHunks) {
        if (line.startsWith('@@ ')) {
          inHunk = true;
          continue;
        }
        if (!inHunk) {
          continue;
        }
        if (line.startsWith('+')) {
          additions++;
        } else if (line.startsWith('-')) {
          deletions++;
        }
      } else if (line.startsWith('+') && !line.startsWith('+++ ') && line !== '+++') {
        additions++;
      } else if (line.startsWith('-') && !line.startsWith('--- ') && line !== '---') {
        deletions++;
      }
    }

    totalAdditions += additions;
    totalDeletions += deletions;

    files.push({
      filename,
      status,
      additions,
      deletions,
      patch: rawFileDiff,
    });
  }

  return {
    files,
    totalAdditions,
    totalDeletions,
    changedFilesCount: files.length,
    rawDiff,
  };
}
