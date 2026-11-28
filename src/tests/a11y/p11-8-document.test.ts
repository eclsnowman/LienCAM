// P11-8 accessibility: document-level checks a screen reader depends on.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const html = readFileSync(resolve(__dirname, '../../../index.html'), 'utf8');

describe('P11-8 document', () => {
  it('declares a page language so screen readers pick the right voice', () => {
    expect(html).toMatch(/<html[^>]*\blang="[a-z]{2}/i);
  });
  it('never blocks pinch zoom', () => {
    const vp = html.match(/<meta[^>]*name="viewport"[^>]*>/i)?.[0] ?? '';
    expect(vp).not.toMatch(/user-scalable\s*=\s*(no|0)/i);
    expect(vp).not.toMatch(/maximum-scale\s*=\s*1(\.0)?\b/i);
  });
  it('has a page title', () => {
    expect(html).toMatch(/<title>[^<]+<\/title>/);
  });
});
