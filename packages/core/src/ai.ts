import { classifyDiff, formatFullCommitMessage } from './classifier.js';
import {
  AvailableModelInfo,
  ConfigOptions,
  CommitMessage,
  CommitGenerationResult,
  ConventionalCommitType,
  ParsedDiff,
  ProviderModelsResult,
} from './types.js';
import { DEFAULT_MAX_DIFF_CHARS } from './constants.js';

const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-6';
const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const DEFAULT_OPENAI_MODEL = 'gpt-6.2-sol';

const CURATED_CLAUDE_MODELS: AvailableModelInfo[] = [
  { id: 'claude-sonnet-5-6', label: 'claude-sonnet-5-6', description: 'Claude Sonnet 5.6 (balanced speed & quality)' },
  { id: 'claude-opus-5-6', label: 'claude-opus-5-6', description: 'Claude Opus 5.6 (frontier coding)' },
  { id: 'claude-haiku-5-5', label: 'claude-haiku-5-5', description: 'Claude Haiku 5.5 (fast & lightweight)' },
  { id: 'claude-fable-5-2', label: 'claude-fable-5-2', description: 'Claude Fable 5.2 (deep reasoning)' },
];

const CURATED_GEMINI_MODELS: AvailableModelInfo[] = [
  { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen', description: 'Gemini 4 Hydrogen (fast coding tier)' },
  { id: 'gemini-4-neon', label: 'gemini-4-neon', description: 'Gemini 4 Neon (high-performance tier)' },
  { id: 'gemini-4-carbon', label: 'gemini-4-carbon', description: 'Gemini 4 Carbon (flagship reasoning)' },
  { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash', description: 'Gemini 3.8 Flash' },
];

const CURATED_OPENAI_MODELS: AvailableModelInfo[] = [
  { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol', description: 'GPT-6.2 Sol (balanced workhorse)' },
  { id: 'gpt-6-luna', label: 'gpt-6-luna', description: 'GPT-6 Luna (fast & cost-efficient)' },
  { id: 'gpt-6.3-astra', label: 'gpt-6.3-astra', description: 'GPT-6.3 Astra (flagship reasoning)' },
  { id: 'gpt-6.1-terra', label: 'gpt-6.1-terra', description: 'GPT-6.1 Terra' },
];

export function getCuratedModelsForProvider(
  provider: ConfigOptions['provider']
): AvailableModelInfo[] {
  if (provider === 'claude') return [...CURATED_CLAUDE_MODELS];
  if (provider === 'gemini') return [...CURATED_GEMINI_MODELS];
  if (provider === 'openai') return [...CURATED_OPENAI_MODELS];
  return [];
}

function normalizeApiKey(rawKey?: string): string {
  if (!rawKey) return '';
  return rawKey
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .replace(/^bearer\s+/i, '')
    .trim();
}

export function resolveModelForProvider(provider: ConfigOptions['provider'], configuredModel?: string): string {
  const trimmed = configuredModel
    ?.trim()
    .replace(/^(?:models|google|anthropic|openai)\//i, '')
    .trim();
  if (provider === 'claude') {
    if (!trimmed || /^(?:gpt-|o[1-9]-?|chatgpt-|gemini-)/i.test(trimmed)) {
      return DEFAULT_CLAUDE_MODEL;
    }
    return trimmed;
  }
  if (provider === 'openai') {
    if (!trimmed || /^(?:gemini-|claude-)/i.test(trimmed)) {
      return DEFAULT_OPENAI_MODEL;
    }
    return trimmed;
  }
  if (provider === 'gemini') {
    if (!trimmed || /^(?:gpt-|o[1-9]-?|chatgpt-|claude-)/i.test(trimmed)) {
      return DEFAULT_GEMINI_MODEL;
    }
    if (/^gemini-3\.7-flash$/i.test(trimmed)) {
      return 'gemini-3.8-flash';
    }
    return trimmed;
  }
  return trimmed || DEFAULT_GEMINI_MODEL;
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

  const providerKey =
    config.provider === 'claude' || config.provider === 'openai' || config.provider === 'gemini'
      ? config.apiKeys?.[config.provider]
      : undefined;
  const apiKey = normalizeApiKey(config.apiKey) || normalizeApiKey(providerKey);
  if (!apiKey) {
    return makeHeuristic(true, `No API key configured for ${config.provider}.`);
  }

  const normalizedConfig: ConfigOptions = { ...config, apiKey };
  const hasExplicitModel = Boolean(config.model?.trim());

  const runProviderCall = async (cfg: ConfigOptions): Promise<CommitGenerationResult> => {
    if (cfg.provider === 'claude') {
      const commit = await generateClaudeCommit(diff, cfg, signal);
      return { commit, providerUsed: 'claude', usedFallback: false };
    }
    if (cfg.provider === 'openai') {
      const commit = await generateOpenAICommit(diff, cfg, signal);
      return { commit, providerUsed: 'openai', usedFallback: false };
    }
    if (cfg.provider === 'gemini') {
      const commit = await generateGeminiCommit(diff, cfg, signal);
      return { commit, providerUsed: 'gemini', usedFallback: false };
    }
    return makeHeuristic(true, `Unsupported provider: ${cfg.provider}`);
  };

  try {
    return await runProviderCall(normalizedConfig);
  } catch (error) {
    if ((error as Error).name === 'AbortError') {
      throw error;
    }

    const reason = (error as Error).message || 'LLM request failed';

    // If user left model on Auto and the default model was not found/available for this key,
    // pull live models for their key once and retry with the top available model.
    if (
      !hasExplicitModel &&
      (config.provider === 'claude' || config.provider === 'gemini' || config.provider === 'openai') &&
      /(?:\(404\)|not found|does not exist|model_not_found)/i.test(reason)
    ) {
      const discovered = await listProviderModels(config.provider, apiKey, signal);
      const tried = resolveModelForProvider(config.provider, config.model);
      const candidate = discovered.models.find((m) => m.id !== tried);
      if (discovered.source === 'live' && candidate) {
        try {
          return await runProviderCall({ ...normalizedConfig, model: candidate.id });
        } catch (retryError) {
          if ((retryError as Error).name === 'AbortError') {
            throw retryError;
          }
          const retryReason = (retryError as Error).message || reason;
          return makeHeuristic(true, retryReason);
        }
      }
    }

    if (config.debug) {
      console.warn(`[conventionalize debug] LLM Provider failed (${reason}). Falling back to heuristic classifier.`);
    }
    return makeHeuristic(true, reason);
  }
}

function scoreClaudeModel(id: string): number {
  const lower = id.toLowerCase();
  const verMatch = lower.match(/(\d+)(?:[.-](\d+))?/);
  const verScore = verMatch ? Number(verMatch[1]) * 100 + Number(verMatch[2] || 0) * 10 : 0;
  let tierBoost = 10;
  if (lower.includes('sonnet')) tierBoost = 40;
  else if (lower.includes('opus')) tierBoost = 35;
  else if (lower.includes('fable')) tierBoost = 30;
  else if (lower.includes('haiku')) tierBoost = 25;
  return verScore * 10 + tierBoost;
}

export function filterAvailableClaudeModels(rawModels: any[]): AvailableModelInfo[] {
  const rawIds = new Set<string>();
  for (const m of rawModels) {
    const id = String(m?.id || '').trim();
    if (id) rawIds.add(id);
  }

  const seen = new Set<string>();
  const collected: AvailableModelInfo[] = [];

  for (const m of rawModels) {
    const id = String(m?.id || '').trim();
    if (!id || !/^claude-/i.test(id)) {
      continue;
    }
    const lifecycle = String(m?.lifecycle || '').toLowerCase();
    if (lifecycle === 'deprecated' || lifecycle === 'retired' || m?.deprecated_at) {
      continue;
    }

    // Drop redundant dated snapshots (e.g. claude-sonnet-4-5-20250929) when canonical alias exists
    const canonical = id.replace(/-\d{8}$/, '');
    if (canonical !== id && rawIds.has(canonical)) {
      continue;
    }

    if (seen.has(id)) continue;
    seen.add(id);

    const displayName = typeof m?.display_name === 'string' ? m.display_name.trim() : '';
    collected.push({
      id,
      label: displayName && displayName.toLowerCase() !== id.toLowerCase() ? `${displayName} (${id})` : id,
    });
  }

  return collected.sort((a, b) => scoreClaudeModel(b.id) - scoreClaudeModel(a.id) || a.id.localeCompare(b.id));
}

function scoreGeminiModel(id: string): number {
  const lower = id.toLowerCase();
  if (lower.startsWith('gemini-4') || lower === 'gemini-helium') return 500;
  if (lower.includes('3.8')) return 400;
  if (lower.includes('3.5') || lower.includes('3.6')) return 350;
  if (lower.includes('3.1')) return 310;
  if (lower.startsWith('gemini-3')) return 300;
  if (lower.startsWith('gemini-2.5')) return 200;
  return 100;
}

export function filterAvailableGeminiModels(rawModels: any[]): AvailableModelInfo[] {
  const rawIds = new Set<string>();
  for (const m of rawModels) {
    const id = String(m?.name || '')
      .replace(/^models\//, '')
      .trim();
    if (id) rawIds.add(id);
  }

  const seen = new Set<string>();
  const collected: AvailableModelInfo[] = [];

  for (const m of rawModels) {
    const methods = m?.supportedGenerationMethods;
    if (!Array.isArray(methods) || !methods.includes('generateContent')) {
      continue;
    }

    const id = String(m?.name || '')
      .replace(/^models\//, '')
      .trim();
    if (!id || !/^gemini-/i.test(id)) {
      continue;
    }

    const desc = String(m?.description || '');
    if (
      /(?:embedding|imagen|veo|-tts\b|-live\b|-audio|-image\b|nano-banana|computer-use|robotics|aqa|bison|gecko)/i.test(
        id
      ) ||
      /\b(?:deprecated|shut\s*down|shutdown|retired|discontinued|end[- ]of[- ]life)\b/i.test(desc) ||
      /^gemini-(?:1\.|3\.7-flash)/i.test(id)
    ) {
      continue;
    }

    // Drop redundant snapshot/alias variants (-001, -latest, -exp-...) when base model exists
    const baseId = id.replace(/(?:-\d{3,}|-latest|-exp(?:-\d+)?)$/i, '');
    if (baseId !== id && rawIds.has(baseId)) {
      continue;
    }

    if (seen.has(id)) continue;
    seen.add(id);

    const displayName = typeof m?.displayName === 'string' ? m.displayName.trim() : '';
    collected.push({
      id,
      label: displayName && displayName.toLowerCase() !== id.toLowerCase() ? `${displayName} (${id})` : id,
      description: desc ? desc.slice(0, 120) : undefined,
    });
  }

  return collected.sort((a, b) => {
    const scoreDiff = scoreGeminiModel(b.id) - scoreGeminiModel(a.id);
    if (scoreDiff !== 0) return scoreDiff;
    const aSnapshot = /-\d{3,}$|-exp\b|-latest\b/i.test(a.id) ? 1 : 0;
    const bSnapshot = /-\d{3,}$|-exp\b|-latest\b/i.test(b.id) ? 1 : 0;
    if (aSnapshot !== bSnapshot) return aSnapshot - bSnapshot;
    return a.id.localeCompare(b.id);
  });
}

function scoreOpenAIModel(id: string): number {
  const lower = id.toLowerCase();
  if (lower.startsWith('gpt-6')) return 600;
  if (lower.startsWith('gpt-5')) return 500;
  if (/^o[2-9]\b|^o[2-9]-/.test(lower)) return 450;
  if (lower.startsWith('gpt-4.1')) return 400;
  if (lower.startsWith('gpt-4')) return 300;
  return 100;
}

export function filterAvailableOpenAIModels(rawModels: any[]): AvailableModelInfo[] {
  const rawIds = new Set<string>();
  for (const m of rawModels) {
    const id = String(m?.id || '').trim();
    if (id) rawIds.add(id);
  }

  const seen = new Set<string>();
  const rows: Array<AvailableModelInfo & { created: number }> = [];

  for (const m of rawModels) {
    const id = String(m?.id || '').trim();
    if (!id || !/^(?:gpt-|o[1-9]|chatgpt-)/i.test(id)) {
      continue;
    }

    if (
      /(?:embedding|whisper|tts|dall-e|-image|-audio|-realtime|-transcribe|moderation|instruct|sora|search-api|codex-mini)/i.test(
        id
      ) ||
      /^(?:gpt-3\.5|babbage|davinci|gpt-4-0|gpt-4-32k|gpt-4\.5)/i.test(id)
    ) {
      continue;
    }

    // Drop redundant chatgpt- aliases or dated snapshots when clean canonical ID exists
    if (/^chatgpt-/i.test(id) && (rawIds.has('gpt-4o') || rawIds.has('gpt-6.2-sol'))) {
      continue;
    }
    const baseId = id.replace(/(?:-\d{4}-\d{2}-\d{2}|-0\d{3}|-latest)$/i, '');
    if (baseId !== id && rawIds.has(baseId)) {
      continue;
    }

    if (seen.has(id)) continue;
    seen.add(id);

    rows.push({
      id,
      label: id,
      created: typeof m?.created === 'number' ? m.created : 0,
    });
  }

  return rows
    .sort((a, b) => {
      const scoreDiff = scoreOpenAIModel(b.id) - scoreOpenAIModel(a.id);
      if (scoreDiff !== 0) return scoreDiff;
      const aDated = /-\d{4}-\d{2}-\d{2}$/.test(a.id) ? 1 : 0;
      const bDated = /-\d{4}-\d{2}-\d{2}$/.test(b.id) ? 1 : 0;
      if (aDated !== bDated) return aDated - bDated;
      if (b.created !== a.created) return b.created - a.created;
      return a.id.localeCompare(b.id);
    })
    .map(({ id, label }) => ({ id, label }));
}

export async function listProviderModels(
  provider: ConfigOptions['provider'],
  apiKey?: string,
  signal?: AbortSignal
): Promise<ProviderModelsResult> {
  const key = normalizeApiKey(apiKey);
  const fallback = getCuratedModelsForProvider(provider);

  if (provider !== 'claude' && provider !== 'gemini' && provider !== 'openai') {
    return { models: fallback, source: 'fallback' };
  }

  if (!key) {
    return { models: fallback, source: 'fallback' };
  }

  try {
    if (provider === 'claude') {
      const collected: any[] = [];
      let afterId: string | undefined = undefined;
      for (let page = 0; page < 5; page++) {
        const cursor = afterId ? `&after_id=${encodeURIComponent(afterId)}` : '';
        const url = `https://api.anthropic.com/v1/models?limit=100${cursor}`;
        const response = await fetch(url, {
          method: 'GET',
          headers: {
            'x-api-key': key,
            'anthropic-version': '2023-06-01',
          },
          signal,
        });
        if (!response.ok) {
          const detail = await readApiErrorDetail(response);
          throw new Error(
            `Claude API error (${response.status})${detail ? `: ${detail}` : ''}`.trim()
          );
        }
        const data = (await response.json()) as any;
        if (Array.isArray(data?.data)) {
          collected.push(...data.data);
        }
        if (data?.has_more && typeof data?.last_id === 'string' && data.last_id) {
          afterId = data.last_id;
        } else {
          break;
        }
      }

      const filtered = filterAvailableClaudeModels(collected);
      if (filtered.length === 0) {
        return {
          models: fallback,
          source: 'fallback',
          error: 'No active Claude models returned for this API key.',
        };
      }
      return { models: filtered, source: 'live' };
    }

    if (provider === 'gemini') {
      const collected: any[] = [];
      let pageToken: string | undefined = undefined;
      for (let page = 0; page < 5; page++) {
        const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
        const url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(key)}${tokenParam}`;
        const response = await fetch(url, { method: 'GET', signal });
        if (!response.ok) {
          const detail = await readApiErrorDetail(response);
          throw new Error(
            `Gemini API error (${response.status})${detail ? `: ${detail}` : ''}`.trim()
          );
        }
        const data = (await response.json()) as any;
        if (Array.isArray(data?.models)) {
          collected.push(...data.models);
        }
        pageToken = typeof data?.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : undefined;
        if (!pageToken) break;
      }

      const filtered = filterAvailableGeminiModels(collected);
      if (filtered.length === 0) {
        return {
          models: fallback,
          source: 'fallback',
          error: 'No active Gemini text models returned for this API key.',
        };
      }
      return { models: filtered, source: 'live' };
    }

    const response = await fetch('https://api.openai.com/v1/models', {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
      signal,
    });
    if (!response.ok) {
      const detail = await readApiErrorDetail(response);
      throw new Error(
        `ChatGPT API error (${response.status})${detail ? `: ${detail}` : ''}`.trim()
      );
    }
    const data = (await response.json()) as any;
    const filtered = filterAvailableOpenAIModels(Array.isArray(data?.data) ? data.data : []);
    if (filtered.length === 0) {
      return {
        models: fallback,
        source: 'fallback',
        error: 'No active ChatGPT models returned for this API key.',
      };
    }
    return { models: filtered, source: 'live' };
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      throw err;
    }
    return {
      models: fallback,
      source: 'fallback',
      error: (err as Error).message || `Failed to list ${provider} models.`,
    };
  }
}

async function readApiErrorDetail(response: Response): Promise<string> {
  try {
    const text = typeof response.text === 'function' ? await response.text() : '';
    if (text) {
      try {
        const parsed = JSON.parse(text) as any;
        const msg = parsed?.error?.message || parsed?.message;
        if (typeof msg === 'string' && msg.trim()) {
          return msg.trim();
        }
      } catch {
        return text.trim().slice(0, 200);
      }
    }
  } catch {
    // Ignore body read error and fall back to status text
  }
  return response.statusText || '';
}

async function generateClaudeCommit(
  diff: ParsedDiff,
  config: ConfigOptions,
  signal?: AbortSignal
): Promise<CommitMessage> {
  const maxChars = config.maxDiffChars || DEFAULT_MAX_DIFF_CHARS;
  const prompt = `Generate a single line Conventional Commit header (type(scope): concise subject) based on this git diff:\n\n${diff.rawDiff.slice(0, maxChars)}`;
  const model = resolveModelForProvider('claude', config.model);

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey!,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal,
  });

  if (!response.ok) {
    const detail = await readApiErrorDetail(response);
    throw new Error(
      `Claude API error (${response.status})${detail ? `: ${detail}` : ''}`.trim()
    );
  }

  const data = (await response.json()) as any;
  const blocks = Array.isArray(data?.content) ? data.content : [];
  const rawText = blocks
    .filter((b: any) => b?.type === 'text' && typeof b?.text === 'string')
    .map((b: any) => b.text.trim())
    .filter(Boolean)
    .join('\n')
    .trim();

  if (!rawText) {
    const reason = data?.stop_reason || 'no text returned';
    throw new Error(`Claude model "${model}" returned an empty response (${reason}).`);
  }

  return parseRawLLMResponse(rawText, diff, config.ticketPrefix, config.defaultScope);
}

async function generateOpenAICommit(
  diff: ParsedDiff,
  config: ConfigOptions,
  signal?: AbortSignal
): Promise<CommitMessage> {
  const maxChars = config.maxDiffChars || DEFAULT_MAX_DIFF_CHARS;
  const prompt = `Generate a single line Conventional Commit header (type(scope): concise subject) based on this git diff:\n\n${diff.rawDiff.slice(0, maxChars)}`;
  const model = resolveModelForProvider('openai', config.model);

  const sendRequest = async (useLegacyMaxTokens = false) =>
    fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey!}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        ...(useLegacyMaxTokens ? { max_tokens: 1024 } : { max_completion_tokens: 1024 }),
      }),
      signal,
    });

  let response = await sendRequest(false);

  if (!response.ok) {
    const detail = await readApiErrorDetail(response);
    if (response.status === 400 && /max_completion_tokens/i.test(detail)) {
      response = await sendRequest(true);
      if (!response.ok) {
        const retryDetail = await readApiErrorDetail(response);
        throw new Error(
          `ChatGPT API error (${response.status})${retryDetail ? `: ${retryDetail}` : ''}`.trim()
        );
      }
    } else {
      throw new Error(
        `ChatGPT API error (${response.status})${detail ? `: ${detail}` : ''}`.trim()
      );
    }
  }

  const data = (await response.json()) as any;
  const rawText = data.choices?.[0]?.message?.content?.trim() || '';
  if (!rawText) {
    throw new Error(`ChatGPT model "${model}" returned an empty response.`);
  }

  return parseRawLLMResponse(rawText, diff, config.ticketPrefix, config.defaultScope);
}

function extractGeminiResponseText(data: any): string {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) {
    return '';
  }
  const outputParts = parts
    .filter((p: any) => !p?.thought && typeof p?.text === 'string')
    .map((p: any) => p.text.trim())
    .filter(Boolean);
  if (outputParts.length > 0) {
    return outputParts.join('\n').trim();
  }
  const anyTextParts = parts
    .filter((p: any) => typeof p?.text === 'string')
    .map((p: any) => p.text.trim())
    .filter(Boolean);
  return anyTextParts.join('\n').trim();
}

async function generateGeminiCommit(
  diff: ParsedDiff,
  config: ConfigOptions,
  signal?: AbortSignal
): Promise<CommitMessage> {
  const maxChars = config.maxDiffChars || DEFAULT_MAX_DIFF_CHARS;
  const prompt = `Generate a single line Conventional Commit (type(scope): summary) for this git diff:\n\n${diff.rawDiff.slice(0, maxChars)}`;
  const modelName = resolveModelForProvider('gemini', config.model);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(config.apiKey!)}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
      },
    }),
    signal,
  });

  if (!response.ok) {
    const detail = await readApiErrorDetail(response);
    throw new Error(
      `Gemini API error (${response.status})${detail ? `: ${detail}` : ''}`.trim()
    );
  }

  const data = (await response.json()) as any;
  const rawText = extractGeminiResponseText(data);
  if (!rawText) {
    const reason =
      data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || 'no text returned';
    throw new Error(`Gemini model "${modelName}" returned an empty response (${reason}).`);
  }

  return parseRawLLMResponse(rawText, diff, config.ticketPrefix, config.defaultScope);
}

const CONVENTIONAL_HEADER_RE = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i;

function stripCodeFences(rawText: string): string {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .trim()
    .split('\n')
    .map((line) =>
      line
        .trim()
        .replace(/^[-*]\s+/, '')
        .replace(/^`+([^`]+)`+$/, '$1')
        .replace(/^\*\*([^*]+)\*\*$/, '$1')
        .trim()
    )
    .filter((line) => line.length > 0 && !line.startsWith('```'));

  const headerLine = lines.find((line) => CONVENTIONAL_HEADER_RE.test(line));
  return headerLine || lines[0] || '';
}

export function parseRawLLMResponse(
  rawText: string,
  diff: ParsedDiff,
  ticketPrefix?: string,
  defaultScope?: string
): CommitMessage {
  const cleaned = stripCodeFences(rawText);
  const match = cleaned.match(CONVENTIONAL_HEADER_RE);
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
