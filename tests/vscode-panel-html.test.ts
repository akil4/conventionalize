import { describe, it, expect } from 'vitest';
import { createNonce, renderPanelHtml } from '../packages/vscode/src/panel-html.js';

describe('panel-html', () => {
  it('generates distinct alphanumeric nonces without Node crypto imports', () => {
    const a = createNonce();
    const b = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(b).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(a).not.toBe(b);
  });

  it('renders strict nonce CSP, all 11 conventional commit types, and all 4 providers', () => {
    const html = renderPanelHtml('https://vscode-cdn.net', 'testnonce123');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("style-src https://vscode-cdn.net 'nonce-testnonce123'");
    expect(html).toContain("script-src 'nonce-testnonce123'");
    expect(html).toContain('<style nonce="testnonce123">');
    expect(html).toContain('<script nonce="testnonce123">');

    for (const type of ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert']) {
      expect(html).toContain(`value="${type}"`);
    }
    for (const provider of ['heuristic', 'claude', 'openai', 'gemini']) {
      expect(html).toContain(`value="${provider}"`);
    }
    expect(html).not.toContain('vscode-lm');
  });

  it('renders dynamic file lists and commit strings via textContent rather than innerHTML', () => {
    const html = renderPanelHtml('https://vscode-cdn.net', 'n1');
    const scriptStart = html.indexOf('<script nonce="n1">');
    const scriptBody = html.slice(scriptStart);
    expect(scriptBody).not.toContain('.innerHTML');
    expect(scriptBody).toContain('.textContent');
    expect(scriptBody).toContain('acquireVsCodeApi()');
    expect(html).toContain('id="modelSelect"');
    expect(html).toContain('id="refreshModelsBtn"');
    expect(html).toContain('id="modelInput"');
    expect(html).toContain('id="modelHint"');
    expect(scriptBody).toContain('claude-sonnet-5-6');
    expect(scriptBody).toContain('gemini-4-hydrogen');
    expect(scriptBody).toContain("type: 'setModel'");
    expect(scriptBody).toContain("type: 'refreshModels'");
  });
});
