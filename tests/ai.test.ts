import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  generateCommitResult,
  listProviderModels,
  parseRawLLMResponse,
  ParsedDiff,
} from '@conventionalize/core/pure';

function makeSampleDiff(): ParsedDiff {
  return {
    files: [
      {
        filename: 'index.ts',
        status: 'modified',
        additions: 4,
        deletions: 1,
        patch: '+++ b/index.ts\n+export const version = 2;',
      },
    ],
    totalAdditions: 4,
    totalDeletions: 1,
    changedFilesCount: 1,
    rawDiff: 'diff --git a/index.ts b/index.ts\n+++ b/index.ts\n+export const version = 2;',
  };
}

describe('Core AI generation & pure entry point', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('resolves provider-appropriate default model when a cross-provider model is configured', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: 'feat: bump version' } }],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await generateCommitResult(makeSampleDiff(), {
      provider: 'openai',
      apiKey: 'sk-test',
      model: 'gemini-3.7-flash',
    });

    expect(res.usedFallback).toBe(false);
    expect(res.commit.formatted).toBe('feat: bump version');

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body);
    expect(body.model).toBe('gpt-6.2-sol');
    expect(body.max_completion_tokens).toBe(1024);
  });

  it('resolves gemini default model when an openai model was left in config', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'feat: use gemini' }] } }],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await generateCommitResult(makeSampleDiff(), {
      provider: 'gemini',
      apiKey: 'gm-test',
      model: 'gpt-6.2-sol',
    });

    expect(res.usedFallback).toBe(false);
    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain('/models/gemini-4-hydrogen:generateContent');
  });

  it('reports fallbackReason and applies defaultScope when LLM provider has no API key', async () => {
    const res = await generateCommitResult(makeSampleDiff(), {
      provider: 'openai',
      apiKey: '',
      defaultScope: 'core',
    });

    expect(res.usedFallback).toBe(true);
    expect(res.fallbackReason).toMatch(/api key/i);
    expect(res.commit.scope).toBe('core');
    expect(res.commit.formatted).toContain('(core):');
  });

  it('reports fallbackReason and applies defaultScope when LLM HTTP request fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
      })
    );

    const res = await generateCommitResult(makeSampleDiff(), {
      provider: 'openai',
      apiKey: 'sk-invalid',
      defaultScope: 'core',
    });

    expect(res.usedFallback).toBe(true);
    expect(res.fallbackReason).toContain('401');
    expect(res.commit.scope).toBe('core');
    expect(res.commit.formatted).toContain('(core):');
  });

  it('strips markdown fences and applies defaultScope in parseRawLLMResponse', () => {
    const parsed = parseRawLLMResponse(
      '```text\nfeat: add retry logic\n```',
      makeSampleDiff(),
      'PROJ-42',
      'core'
    );

    expect(parsed.type).toBe('feat');
    expect(parsed.scope).toBe('core');
    expect(parsed.formatted).toBe('feat(core): [PROJ-42] add retry logic');
  });

  it('normalizes models/ prefix and upgrades deprecated gemini-3.7-flash to gemini-3.8-flash', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'feat: use flash model' }] } }],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await generateCommitResult(makeSampleDiff(), {
      provider: 'gemini',
      apiKey: '  "Bearer AIza-key-1"  ',
      model: 'models/gemini-3.1-flash-lite',
    });
    expect(fetchMock.mock.calls[0][0]).toContain('/models/gemini-3.1-flash-lite:generateContent?key=AIza-key-1');

    await generateCommitResult(makeSampleDiff(), {
      provider: 'gemini',
      apiKey: 'AIza-key-2',
      model: 'gemini-3.7-flash',
    });
    expect(fetchMock.mock.calls[1][0]).toContain('/models/gemini-3.8-flash:generateContent?key=AIza-key-2');
  });

  it('ignores thought parts from Gemini thinking models and finds conventional header after preamble', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: 'Let me think about the diff first...' },
                { text: 'Here is your commit message:\n`fix(auth): validate expiry tokens`' },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await generateCommitResult(makeSampleDiff(), {
      provider: 'gemini',
      apiKey: 'AIza-thinking',
      model: 'gemini-3.8-flash',
    });

    expect(res.usedFallback).toBe(false);
    expect(res.providerUsed).toBe('gemini');
    expect(res.commit.formatted).toBe('fix(auth): validate expiry tokens');
  });

  it('surfaces Gemini JSON error detail and empty finishReason instead of silent fallback', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        statusText: '',
        text: async () => JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }),
      })
    );

    const apiErrRes = await generateCommitResult(makeSampleDiff(), {
      provider: 'gemini',
      apiKey: 'bad-key',
    });
    expect(apiErrRes.usedFallback).toBe(true);
    expect(apiErrRes.fallbackReason).toContain('API key not valid');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [] } }],
        }),
      })
    );

    const emptyRes = await generateCommitResult(makeSampleDiff(), {
      provider: 'gemini',
      apiKey: 'AIza-key',
    });
    expect(emptyRes.usedFallback).toBe(true);
    expect(emptyRes.fallbackReason).toContain('MAX_TOKENS');
  });

  it('pulls active text models from Gemini API across pages and drops redundant snapshots/deprecated items', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          models: [
            { name: 'models/gemini-1.5-flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-2.5-flash-001', supportedGenerationMethods: ['generateContent'] },
            {
              name: 'models/gemini-3.8-flash',
              displayName: 'Gemini 3.8 Flash',
              description: 'Active GA Flash tier',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-3-pro-image',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-3.8-live',
              supportedGenerationMethods: ['bidiGenerateContent'],
            },
            {
              name: 'models/text-embedding-004',
              supportedGenerationMethods: ['embedContent'],
            },
          ],
          nextPageToken: 'page2',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          models: [
            {
              name: 'models/gemini-4-carbon',
              displayName: 'Gemini 4 Carbon',
              description: 'Frontier paid reasoning model',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-legacy',
              description: 'Deprecated and shut down',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const res = await listProviderModels('gemini', 'AIza-live');
    expect(res.source).toBe('live');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.models.map((m) => m.id)).toEqual(['gemini-4-carbon', 'gemini-3.8-flash', 'gemini-2.5-flash']);
  });

  it('pulls active ChatGPT models from /v1/models including paid tiers while collapsing redundant aliases', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: [
            { id: 'gpt-3.5-turbo', created: 100 },
            { id: 'gpt-4o', created: 200 },
            { id: 'gpt-4o-2024-11-20', created: 210 },
            { id: 'chatgpt-4o-latest', created: 220 },
            { id: 'gpt-4.5-preview', created: 250 },
            { id: 'dall-e-3', created: 300 },
            { id: 'text-embedding-3-large', created: 400 },
            { id: 'gpt-6-luna', created: 500 },
            { id: 'gpt-6.3-astra', created: 600 },
          ],
        }),
      })
    );

    const res = await listProviderModels('openai', 'sk-live');
    expect(res.source).toBe('live');
    expect(res.models.map((m) => m.id)).toEqual(['gpt-6.3-astra', 'gpt-6-luna', 'gpt-4o']);
  });

  it('supports Claude API generation, thinking-block filtering, and live active model discovery', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: [
            { id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', lifecycle: 'active' },
            { id: 'claude-sonnet-5-6', display_name: 'Claude Sonnet 5.6', lifecycle: 'active' },
            { id: 'claude-sonnet-5-6-20260101', display_name: 'Claude Sonnet Snapshot', lifecycle: 'active' },
            { id: 'claude-old', lifecycle: 'deprecated', deprecated_at: '2026-01-01T00:00:00Z' },
          ],
          has_more: false,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          content: [
            { type: 'thinking', thinking: 'Inspecting diff...' },
            { type: 'text', text: 'feat(api): add claude provider support' },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const models = await listProviderModels('claude', 'sk-ant-test');
    expect(models.source).toBe('live');
    expect(models.models.map((m) => m.id)).toEqual(['claude-sonnet-5-6', 'claude-opus-5-6']);

    const res = await generateCommitResult(makeSampleDiff(), {
      provider: 'claude',
      apiKey: 'sk-ant-test',
      model: 'claude-opus-5-6',
    });
    expect(res.usedFallback).toBe(false);
    expect(res.providerUsed).toBe('claude');
    expect(res.commit.formatted).toBe('feat(api): add claude provider support');
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.anthropic.com/v1/messages');
    expect((fetchMock.mock.calls[1][1] as any).headers['x-api-key']).toBe('sk-ant-test');
  });

  it('retries with top live model when Auto default model returns 404 for the key', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        text: async () => JSON.stringify({ error: { message: 'Model not found' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          models: [
            {
              name: 'models/gemini-3.8-flash',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'feat: auto fallback succeeded' }] } }],
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const res = await generateCommitResult(makeSampleDiff(), {
      provider: 'gemini',
      apiKey: 'AIza-paid-tier',
    });

    expect(res.usedFallback).toBe(false);
    expect(res.providerUsed).toBe('gemini');
    expect(res.commit.formatted).toBe('feat: auto fallback succeeded');
    expect(fetchMock.mock.calls[2][0]).toContain('/models/gemini-3.8-flash:generateContent');
  });
});
