// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';

const response = (path: string, userAgent = '') =>
  middleware(
    new NextRequest(`http://localhost:3000${path}`, { headers: { 'user-agent': userAgent } }),
  );
const coep = (path: string, userAgent = '') =>
  response(path, userAgent).headers.get('Cross-Origin-Embedder-Policy');

describe('middleware cross-origin isolation headers', () => {
  it.each([
    [
      'Chrome',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
      'credentialless',
    ],
    [
      'a Chromium older than the header value',
      'Mozilla/5.0 (Linux; Android 8.1.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/95.0.4638.74 Safari/537.36',
      'require-corp',
    ],
    [
      'Safari',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15',
      'require-corp',
    ],
    [
      'Chrome on iOS, which is WebKit',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/159.0.0.0 Mobile/15E148 Safari/604.1',
      'require-corp',
    ],
    ['an unknown client', '', 'require-corp'],
  ])('lets pictures from other sites load where the page stays isolated: %s', (_name, ua, expected) => {
    // A browser that doesn't know `credentialless` drops the isolation Turso needs.
    for (const path of ['/', '/library', '/reader', '/settings', '/search']) {
      expect(coep(path, ua)).toBe(expected);
    }
  });

  it('always pairs COOP same-origin on document responses', () => {
    for (const path of ['/', '/library', '/reader', '/settings', '/s/tok']) {
      expect(response(path).headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    }
  });
});
