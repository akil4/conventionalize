import { classifyDiff, formatFullCommitMessage } from './classifier.js';
import {
  ConfigOptions,
  CommitMessage,
  CommitGenerationResult,
  ConventionalCommitType,
  ParsedDiff,
} from './types.js';
import { DEFAULT_MAX_DIFF_CHARS } from './constants.js';

export function resolveModelForProvider(provider: ConfigOptions['provider'], configuredModel?: string): string {
  const trimmed = configuredModel?.trim();
  if (provider === 'openai') {
    if (!trimmed || /^gemini-/i.test(trimmed)) {
      return 'gpt-4o-mini';
    }
    return trimmed;
  }
  if (provider === 'gemini') {
    if (!trimmed || /^(?:gpt-|o[134]-?)/i.test(trimmed)) {
      return 'gemini-3.7-flash';
    }
    return trimmed;
  }
  return trimmed || 'gemini-3.7-flash';
}

export function applyDefaultScope(commit: CommitMessage, defaultScope?: string): CommitMessage {
  const cleanScope = defaultScope?.trim();
  if (!cleanScope || commit.scope) {
    return commit;
  }
  const updated: CommitMessage = {
    ...commit,
    scope: cleanScope,
  };
  updated.formatted = formatFullCommitMessage(updated, false);
  return updated;
}

export async function generateCommitMessage(
  diff: ParsedDiff,
  config: ConfigOptions,
  signal?: AbortSignal
): Promise<CommitMessage> {
  const res = await generateCommitResult(diff, config, signal);
  return res.commit;
}

export async function generateCommitResult(
  diff: ParsedDiff,
  config: ConfigOptions,
  signal?: AbortSignal
): Promise<CommitGenerationResult> {
  if (diff.files.length === 0) {
    throw new Error('No staged changes detected. Stage files using `git add` before running conventionalize.');
  }

  const makeHeuristic = (usedFallback: boolean, fallbackReason?: string): CommitGenerationResult => ({
    commit: applyDefaultScope(
      classifyDiff(diff, config.ticketPrefix, config.maxSummaryLength),
      config.defaultScope
    ),
    providerUsed: 'heuristic',
    usedFallback,
    fallbackReason,
  });

  if (config.provider === 'heuristic') {
    return makeHeuristic(false);
  }

  if (!config.apiKey?.trim()) {
    return makeHeuristic(true, `No API key configured for ${config.provider}.`);
  }

  try {
    if (config.provider === 'openai') {
      const commit = await generateOpenAICommit(diff, config, signal);
      return { commit, providerUsed: 'openai', usedFallback: false };
    }
    if (config.provider === 'gemini') {
      const commit = await generateGeminiCommit(diff, config, signal);
      return { commit, providerUsed: 'gemini', usedFallback: false };
    }
  } catch (error) {
    if ((error as Error).name === 'AbortError') {
      throw error;
    }
    const reason = (error as Error).message || 'LLM request failed';
    if (config.debug) {
      console.warn(`[conventionalize debug] LLM Provider failed (${reason}). Falling back to heuristic classifier.`);
    }
    return makeHeuristic(true, reason);
  }

  return makeHeuristic(true, `Unsupported provider: ${config.provider}`);
}

async function generateOpenAICommit(
  diff: ParsedDiff,
  config: ConfigOptions,
  signal?: AbortSignal
): Promise<CommitMessage> {
  const maxChars = config.maxDiffChars || DEFAULT_MAX_DIFF_CHARS;
  const prompt = `Generate a single line Conventional Commit header (type(scope): concise subject) based on this git diff:\n\n${diff.rawDiff.slice(0, maxChars)}`;
  const model = resolveModelForProvider('openai', config.model);

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey!.trim()}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 100,
    }),
    signal,
  });

  if (!response.ok) {
    throw new Error(`OpenAI API error: ${response.status} ${response.statusText}`.trim());
  }

  const data = (await response.json()) as any;
  const rawText = data.choices?.[0]?.message?.content?.trim() || '';

  return parseRawLLMResponse(rawText, diff, config.ticketPrefix, config.defaultScope);
}

async function generateGeminiCommit(
  diff: ParsedDiff,
  config: ConfigOptions,
  signal?: AbortSignal
): Promise<CommitMessage> {
  const maxChars = config.maxDiffChars || DEFAULT_MAX_DIFF_CHARS;
  const prompt = `Generate a single line Conventional Commit (type(scope): summary) for this git diff:\n\n${diff.rawDiff.slice(0, maxChars)}`;
  const modelName = resolveModelForProvider('gemini', config.model);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${config.apiKey!.trim()}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
    }),
    signal,
  });

  if (!response.ok) {
    throw new Error(`Gemini API error: ${response.status} ${response.statusText}`.trim());
  }

  const data = (await response.json()) as any;
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';

  return parseRawLLMResponse(rawText, diff, config.ticketPrefix, config.defaultScope);
}

function stripCodeFences(rawText: string): string {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .trim()
    .split('\n')
    .filter((line) => !line.trim().startsWith('```'));
  return (lines[0] || '').trim();
}

export function parseRawLLMResponse(
  rawText: string,
  diff: ParsedDiff,
  ticketPrefix?: string,
  defaultScope?: string
): CommitMessage {
  const cleaned = stripCodeFences(rawText);
  const match = cleaned.match(/^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i);
  if (match) {
    const type = match[1].toLowerCase() as ConventionalCommitType;
    const scope = match[2]?.trim() || undefined;
    const isBreaking = Boolean(match[3]);
    let subject = match[4].trim();

    if (ticketPrefix && ticketPrefix.trim() && !subject.toUpperCase().includes(ticketPrefix.trim().toUpperCase())) {
      subject = `[${ticketPrefix.trim().toUpperCase()}] ${subject}`;
    }

    const base = classifyDiff(diff, ticketPrefix);
    const commit: CommitMessage = {
      type,
      scope,
      isBreaking,
      subject,
      body: base.body,
      breakingMessage: isBreaking ? base.breakingMessage : undefined,
      formatted: '',
    };
    commit.formatted = formatFullCommitMessage(commit, false);
    return applyDefaultScope(commit, defaultScope);
  }

  const fallback = applyDefaultScope(classifyDiff(diff, ticketPrefix), defaultScope);
  if (cleaned) {
    fallback.subject = cleaned.slice(0, 72);
    fallback.formatted = formatFullCommitMessage(fallback, false);
  }
  return fallback;
}
