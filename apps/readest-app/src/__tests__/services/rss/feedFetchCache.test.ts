// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/environment', () => ({
  isWebAppPlatform: () => true,
  isTauriAppPlatform: () => false,
  getAPIBaseUrl: () => '/api',
  getNodeAPIBaseUrl: () => '/node-api',
}));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));

import { fetchFeedText } from '@/services/rss/feedClient';
import { guardedFetchText } from '@/services/rss/feedGuardedFetch';

// Feeds are fetched directly on every platform and stay out of the service
// worker cache; OPDS no longer proxies them through Readest's servers.
describe.each([
  ['fetchFeedText', fetchFeedText],
  ['guardedFetchText', guardedFetchText],
])('%s', (_name, fetchText) => {
  beforeAll(() => {
    // guardedFetchText refuses loopback hosts, so serve the app from a public one.
    (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(
      'https://reader.example.com/library',
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('fetches feeds directly and keeps both out of the service worker cache', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('<rss/>'));
    vi.stubGlobal('fetch', fetchMock);

    await fetchText('https://reader.example.com/feeds/blog.xml');
    await fetchText('https://blog.example.net/feed.xml');

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://reader.example.com/feeds/blog.xml',
      'https://blog.example.net/feed.xml',
    ]);
    for (const [, init] of fetchMock.mock.calls) expect(init.cache).toBe('no-store');
  });

  it('gives up on a site that never answers', async () => {
    vi.useFakeTimers();
    try {
      const silent = (_url: string, { signal }: RequestInit) =>
        new Promise((_, reject) =>
          signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        );
      vi.stubGlobal('fetch', vi.fn(silent));
      const failed = vi.fn();
      void fetchText('https://blog.example.net/feed.xml').catch(failed);
      await vi.advanceTimersByTimeAsync(31_000);
      expect(failed).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
