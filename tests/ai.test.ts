import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  generateCommitResult,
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
    expect(body.model).toBe('gpt-4o-mini');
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
      model: 'gpt-4o-mini',
    });

    expect(res.usedFallback).toBe(false);
    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain('/models/gemini-3.7-flash:generateContent');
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
});
