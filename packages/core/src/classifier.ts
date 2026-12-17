import { DEFAULT_MAX_SUMMARY_LENGTH } from './constants.js';
import { CommitMessage, ConventionalCommitType, FileDiff, ParsedDiff } from './types.js';

export function formatCommitHeader(
  commit: Pick<CommitMessage, 'type' | 'scope' | 'isBreaking' | 'subject'>
): string {
  const formattedScope = commit.scope ? `(${commit.scope})` : '';
  const breakingBang = commit.isBreaking ? '!' : '';
  return `${commit.type}${formattedScope}${breakingBang}: ${commit.subject}`;
}

export function formatFullCommitMessage(commit: CommitMessage, includeBody = false): string {
  const sections = [formatCommitHeader(commit)];
  if (includeBody && commit.body) {
    sections.push(commit.body);
  }
  if (commit.isBreaking && commit.breakingMessage) {
    sections.push(`BREAKING CHANGE: ${commit.breakingMessage}`);
  }
  return sections.join('\n\n');
}

function normalizePath(file: string): string {
  return file.replace(/\\/g, '/');
}

function baseName(file: string): string {
  const normalized = normalizePath(file);
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function isTestFile(file: string): boolean {
  const normalized = normalizePath(file);
  if (isDocFile(normalized) && !/[._-](?:test|spec)\.[^/]+$/i.test(normalized)) {
    return false;
  }
  return /(?:^|[\/._-])(test|spec)s?(?:[\/._-]|$)/i.test(normalized);
}

function isDocFile(file: string): boolean {
  const lower = normalizePath(file).toLowerCase();
  const base = baseName(lower);
  return (
    lower.endsWith('.md') ||
    lower.endsWith('.mdx') ||
    lower.endsWith('.txt') ||
    lower.endsWith('.rst') ||
    lower.endsWith('.adoc') ||
    lower.startsWith('docs/') ||
    /^(?:readme|changelog|contributing|license)(?:\.[^/]+)?$/.test(base)
  );
}

function isCiFile(file: string): boolean {
  const lower = normalizePath(file).toLowerCase();
  const base = baseName(lower);
  return (
    lower.startsWith('.github/workflows/') ||
    (lower.startsWith('.github/') && !lower.includes('issue_template')) ||
    lower.startsWith('.circleci/') ||
    lower.startsWith('.gitlab-ci') ||
    base === '.travis.yml' ||
    base === 'jenkinsfile' ||
    base.startsWith('azure-pipelines') ||
    /^dockerfile(?:\.|$)/.test(base) ||
    /^docker-compose.*\.(?:ya?ml)$/.test(base)
  );
}

function isLockFile(file: string): boolean {
  const base = baseName(file).toLowerCase();
  return (
    base === 'package-lock.json' ||
    base === 'pnpm-lock.yaml' ||
    base === 'yarn.lock' ||
    base === 'bun.lockb' ||
    base === 'cargo.lock' ||
    base === 'go.sum'
  );
}

function isBuildFile(file: string): boolean {
  const base = baseName(file).toLowerCase();
  return (
    base === 'package.json' ||
    isLockFile(file) ||
    /^tsconfig(?:\.[^/]+)?\.json$/.test(base) ||
    /^(?:vitest|jest|vite|webpack|rollup|esbuild|tsup|babel)\.config\.[^/]+$/.test(base) ||
    base === 'makefile' ||
    base === '.vscodeignore' ||
    base === 'cargo.toml' ||
    base === 'pyproject.toml' ||
    base === 'go.mod' ||
    base === 'pom.xml' ||
    base === 'build.gradle' ||
    base === 'build.gradle.kts'
  );
}

function isStyleFile(file: string): boolean {
  const lower = normalizePath(file).toLowerCase();
  const base = baseName(lower);
  return (
    lower.endsWith('.css') ||
    lower.endsWith('.scss') ||
    lower.endsWith('.sass') ||
    lower.endsWith('.less') ||
    base.startsWith('.prettier') ||
    base.startsWith('prettier.config.') ||
    base.startsWith('.eslint') ||
    base.startsWith('eslint.config.') ||
    base === '.editorconfig'
  );
}

function looksLikeUnifiedPatch(raw: string): boolean {
  return /^diff --git /m.test(raw) || /^@@ /m.test(raw) || /^\+\+\+ /m.test(raw);
}

function extractPatchAddedLines(raw: string): string {
  if (!raw) return '';
  if (!looksLikeUnifiedPatch(raw)) {
    return raw;
  }

  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const hasHunks = lines.some((l) => l.startsWith('@@ '));
  const added: string[] = [];
  let inHunk = false;

  for (const line of lines) {
    if (hasHunks) {
      if (line.startsWith('diff --git ')) {
        inHunk = false;
        continue;
      }
      if (line.startsWith('@@ ')) {
        inHunk = true;
        continue;
      }
      if (!inHunk) {
        continue;
      }
      if (line.startsWith('+')) {
        added.push(line.slice(1));
      }
    } else if (line.startsWith('+') && !line.startsWith('+++ ') && line !== '+++') {
      added.push(line.slice(1));
    }
  }

  return added.join('\n');
}

function extractChangedContent(diff: ParsedDiff, targetFiles?: FileDiff[]): string {
  if (targetFiles && targetFiles.length > 0 && targetFiles.length < diff.files.length) {
    const patches = targetFiles.map((f) => f.patch || '').filter(Boolean);
    if (patches.length > 0 && patches.some(looksLikeUnifiedPatch)) {
      return patches.map(extractPatchAddedLines).filter(Boolean).join('\n');
    }
  }
  return extractPatchAddedLines(diff.rawDiff || '');
}

function detectBreakingChange(
  addedContent: string,
  allowBreaking: boolean
): { isBreaking: boolean; breakingMessage?: string } {
  if (!allowBreaking || !addedContent) {
    return { isBreaking: false };
  }

  const lines = addedContent.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    // Only treat standalone breaking markers/footers as breaking changes, ignoring
    // TS object keys (`breaking:`), UI labels (`Breaking:`), and string literals.
    const match = line.match(
      /^(?:\+?\s*(?:\/\/|#|\/\*+|\*|<!--|>)?\s*)BREAKING(?:[ -]CHANGE):\s*([^\r\n]+)$/
    );
    if (match) {
      const msg = match[1].replace(/\*\/\s*$/, '').replace(/-->\s*$/, '').trim();
      if (msg) {
        return { isBreaking: true, breakingMessage: msg };
      }
    }
  }

  return { isBreaking: false };
}

function hasInlineTestAssertions(addedContent: string): boolean {
  return /\b(?:describe|it|test)\s*\(\s*['"`]|(?:^|[^\w.])expect\s*\([^)\n]+\)\s*\./m.test(
    addedContent
  );
}

function hasFixKeywords(addedContent: string, allowExceptionOnly: boolean): boolean {
  const cleaned = addedContent
    .toLowerCase()
    .replace(/(?:position|background-attachment)\s*:\s*fixed\b/g, '')
    .replace(/\bfixed-\w+/g, '');

  if (/\b(?:fix(?:es|ed)?|bug(?:fix)?|hotfix|handlefix|null[- ]?pointer|regression|crash)\b/.test(cleaned)) {
    return true;
  }
  return allowExceptionOnly && /\bexception\b/.test(cleaned);
}

function isAssetFile(file: string): boolean {
  return /\.(?:png|jpe?g|gif|svg|ico|webp|bmp|woff2?|ttf|eot|otf|pdf|zip|vsix)$/i.test(
    normalizePath(file)
  );
}

const CODE_EXTENSION_RE =
  /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|cs|cpp|cc|c|h|hpp|rb|php|swift|scala|vue|svelte)$/i;
const MARKUP_STYLE_EXTENSION_RE = /\.(?:html?|css|scss|sass|less|xml)$/i;
const GENERIC_FILENAMES = new Set([
  'index',
  'main',
  'app',
  'mod',
  'lib',
  '__init__',
  'init',
  'server',
  'client',
  'style',
  'styles',
  'script',
  'scripts',
]);
const GENERIC_CONTAINERS = new Set([
  'src',
  'lib',
  'app',
  'packages',
  'apps',
  'dist',
  'build',
  'public',
  'assets',
  'pages',
  'routes',
]);

function filePriorityTier(file: FileDiff): number {
  const lower = normalizePath(file.filename).toLowerCase();
  if (CODE_EXTENSION_RE.test(lower)) return 4;
  if (MARKUP_STYLE_EXTENSION_RE.test(lower)) return 3;
  if (!isDocFile(lower) && !isAssetFile(lower) && !isLockFile(lower)) return 2;
  if (isDocFile(lower)) return 1;
  return 0;
}

function sortFilesByPriority(files: FileDiff[], preferAdded = false): FileDiff[] {
  const nonLocks = files.filter((f) => !isLockFile(f.filename));
  const pool = nonLocks.length > 0 ? nonLocks : files;
  return [...pool].sort((a, b) => {
    const tierDiff = filePriorityTier(b) - filePriorityTier(a);
    if (tierDiff !== 0) {
      return tierDiff;
    }
    if (preferAdded) {
      const aAddedCode = a.status === 'added' && !isAssetFile(a.filename);
      const bAddedCode = b.status === 'added' && !isAssetFile(b.filename);
      if (aAddedCode !== bAddedCode) {
        return aAddedCode ? -1 : 1;
      }
    }
    return b.additions + b.deletions - (a.additions + a.deletions);
  });
}

function pickPrimaryFile(files: FileDiff[], preferAdded = false): FileDiff | undefined {
  return sortFilesByPriority(files, preferAdded)[0];
}

function deriveModuleName(filePath: string): string | undefined {
  const stem = baseName(filePath).replace(/\.[^/.]+$/, '');
  if (!stem) return undefined;
  if (!GENERIC_FILENAMES.has(stem.toLowerCase())) {
    return stem;
  }

  const parts = normalizePath(filePath).split('/');
  for (let i = parts.length - 2; i >= 0; i--) {
    const segment = parts[i];
    if (segment && !GENERIC_CONTAINERS.has(segment.toLowerCase())) {
      return segment;
    }
  }
  return undefined;
}

function summarizeFileList(files: FileDiff[], preferAdded = true): string {
  const ordered = sortFilesByPriority(files, preferAdded).map((f) => baseName(f.filename));
  const unique = Array.from(new Set(ordered));
  if (unique.length === 0) return 'files';
  if (unique.length === 1) return unique[0];
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;
  if (unique.length === 3) return `${unique[0]}, ${unique[1]}, and ${unique[2]}`;
  const fullJoined = `${unique.slice(0, -1).join(', ')}, and ${unique[unique.length - 1]}`;
  if (unique.length <= 4 && fullJoined.length <= 48) {
    return fullJoined;
  }
  return `${unique[0]}, ${unique[1]}, and ${unique.length - 2} more files`;
}

function truncateSubjectToFit(
  commit: Pick<CommitMessage, 'type' | 'scope' | 'isBreaking' | 'subject'>,
  maxSummaryLength: number
): string {
  const header = formatCommitHeader(commit);
  if (maxSummaryLength <= 0 || header.length <= maxSummaryLength) {
    return commit.subject;
  }
  const prefixLength = header.length - commit.subject.length;
  const budget = maxSummaryLength - prefixLength;
  if (budget <= 3) {
    return commit.subject.slice(0, Math.max(1, budget));
  }
  return `${commit.subject.slice(0, budget - 3).trimEnd()}...`;
}

export function inferScope(filenames: string[]): string | undefined {
  if (!filenames || filenames.length === 0) return undefined;

  const hasNonTestFiles = filenames.some((f) => !isTestFile(f));
  const candidateFiles = hasNonTestFiles ? filenames.filter((f) => !isTestFile(f)) : filenames;

  const scopes = new Set<string>();

  for (const file of candidateFiles) {
    const parts = normalizePath(file).split('/');
    if (parts.length > 1) {
      if (parts[0] === 'src' || parts[0] === 'lib' || parts[0] === 'app') {
        if (parts.length > 2) {
          scopes.add(parts[1]);
        }
      } else if (parts[0] === 'packages' || parts[0] === 'apps') {
        if (parts.length > 2) {
          scopes.add(parts[1]);
        }
      } else if (parts[0] === 'tests' || parts[0] === 'test') {
        scopes.add('test');
      } else if (parts[0] === '.github') {
        scopes.add(parts[1] === 'workflows' ? 'ci' : 'github');
      } else {
        scopes.add(parts[0]);
      }
    }
  }

  if (scopes.size === 1) {
    return Array.from(scopes)[0];
  }

  return undefined;
}

export function classifyDiff(
  diff: ParsedDiff,
  ticketPrefix?: string,
  maxSummaryLength = DEFAULT_MAX_SUMMARY_LENGTH
): CommitMessage {
  const filenames = diff.files.map((f) => f.filename);
  const allDocs = filenames.length > 0 && filenames.every(isDocFile);
  const allTests = filenames.length > 0 && filenames.every(isTestFile);
  const allCi =
    filenames.length > 0 &&
    filenames.some(isCiFile) &&
    filenames.every((f) => isCiFile(f) || isDocFile(f));
  const allBuild =
    filenames.length > 0 &&
    filenames.some(isBuildFile) &&
    filenames.every((f) => isBuildFile(f) || isDocFile(f));
  const allStyle = filenames.length > 0 && filenames.every(isStyleFile);

  const prodCodeFiles = diff.files.filter(
    (f) => !isTestFile(f.filename) && !isDocFile(f.filename) && !isCiFile(f.filename) && !isBuildFile(f.filename)
  );
  const allTestsWithConfig =
    filenames.length > 0 &&
    prodCodeFiles.length === 0 &&
    filenames.some(isTestFile) &&
    filenames.every((f) => isTestFile(f) || isBuildFile(f) || isDocFile(f));
  const analysisFiles = prodCodeFiles.length > 0 ? prodCodeFiles : diff.files;
  const changedContent = extractChangedContent(diff, prodCodeFiles.length > 0 ? prodCodeFiles : undefined);

  const { isBreaking, breakingMessage } = detectBreakingChange(changedContent, !allDocs);

  let type: ConventionalCommitType = 'chore';
  let subject = 'update files';

  const hasAddedProdFile = analysisFiles.some((f) => f.status === 'added');
  const allAdded = diff.files.length > 0 && diff.files.every((f) => f.status === 'added');
  const allEmptyAdded = allAdded && diff.totalAdditions === 0 && diff.totalDeletions === 0;
  const allDeleted =
    analysisFiles.length > 0 && analysisFiles.every((f) => f.status === 'deleted');
  const analysisAdditions = analysisFiles.reduce((sum, f) => sum + f.additions, 0);
  const analysisDeletions = analysisFiles.reduce((sum, f) => sum + f.deletions, 0);
  const allAnalysisCodeFiles =
    analysisFiles.length > 0 &&
    analysisFiles.every((f) => /\.(?:[cm]?[jt]sx?|py|go|rs|java|rb|php)$/i.test(f.filename));

  if (
    allTests ||
    allTestsWithConfig ||
    (allAnalysisCodeFiles && !hasAddedProdFile && !allDocs && hasInlineTestAssertions(changedContent))
  ) {
    type = 'test';
    const testFiles = diff.files.filter((f) => isTestFile(f.filename));
    const primary = pickPrimaryFile(testFiles.length > 0 ? testFiles : diff.files, true);
    const target = primary ? baseName(primary.filename) : 'test';
    subject = `add/update tests for ${target}`;
  } else if (allEmptyAdded) {
    type = 'chore';
    subject = `add ${summarizeFileList(diff.files, true)}`;
  } else if (allDocs) {
    type = 'docs';
    const primary = pickPrimaryFile(diff.files, false);
    const target = primary ? baseName(primary.filename) : 'documentation';
    const verb = allAdded ? 'add' : 'update';
    subject = `${verb} ${target} documentation`;
  } else if (allCi) {
    type = 'ci';
    subject = 'update continuous integration workflows';
  } else if (allBuild) {
    type = 'build';
    subject = 'update dependencies and build configuration';
  } else if (allStyle) {
    type = 'style';
    const primary = pickPrimaryFile(diff.files, false);
    if (!primary) {
      subject = 'update code formatting';
    } else if (allAdded) {
      subject = `add ${summarizeFileList(diff.files, true)}`;
    } else {
      subject = `update ${baseName(primary.filename)} styles`;
    }
  } else if (allDeleted) {
    type = 'refactor';
    const primary = pickPrimaryFile(analysisFiles, false);
    subject = primary ? `remove ${baseName(primary.filename)}` : 'remove unused files';
  } else if (!hasAddedProdFile && hasFixKeywords(changedContent, true)) {
    type = 'fix';
    const primary = pickPrimaryFile(analysisFiles, false);
    const targetFile = primary ? baseName(primary.filename) : 'component';
    subject = `resolve issue in ${targetFile}`;
  } else if (
    hasAddedProdFile ||
    (analysisAdditions > 0 && analysisAdditions > analysisDeletions * 2)
  ) {
    type = 'feat';
    const primary = pickPrimaryFile(analysisFiles, true);
    const moduleName = primary ? deriveModuleName(primary.filename) : undefined;
    if (moduleName) {
      subject = `implement ${moduleName} functionality`;
    } else {
      subject = `add ${summarizeFileList(diff.files, true)}`;
    }
  } else if (analysisAdditions > 0 && analysisDeletions > 0) {
    type = 'refactor';
    const primary = pickPrimaryFile(analysisFiles, false);
    const refactoredFile = primary ? baseName(primary.filename) : 'modules';
    subject = `refactor and optimize ${refactoredFile}`;
  } else {
    type = 'chore';
    const unit = diff.changedFilesCount === 1 ? 'file' : 'files';
    subject = `maintain repository files (${diff.changedFilesCount} ${unit} changed)`;
  }

  if (ticketPrefix && ticketPrefix.trim()) {
    const cleanTicket = ticketPrefix.trim().toUpperCase();
    subject = `[${cleanTicket}] ${subject}`;
  }

  let scope = inferScope(filenames);
  if (scope === type) {
    scope = undefined;
  }

  subject = truncateSubjectToFit({ type, scope, isBreaking, subject }, maxSummaryLength);

  let body: string | undefined = undefined;
  if (diff.files.length > 0) {
    body =
      `Changed ${diff.changedFilesCount} file(s) with ${diff.totalAdditions} addition(s) and ${diff.totalDeletions} deletion(s).\nFiles:\n` +
      diff.files.map((f) => `- ${f.status}: ${f.filename} (+${f.additions}/-${f.deletions})`).join('\n');
  }

  const commit: CommitMessage = {
    type,
    scope,
    isBreaking,
    subject,
    body,
    breakingMessage,
    formatted: '',
  };
  commit.formatted = formatFullCommitMessage(commit, false);

  return commit;
}
