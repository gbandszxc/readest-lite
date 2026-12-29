// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createWebDAVProvider } from '@/services/sync/providers/webdav/WebDAVProvider';
import type { WebDAVSettings } from '@/types/settings';

const settings: WebDAVSettings = {
  enabled: true,
  serverUrl: 'https://dav.example.com/dav/',
  username: 'alice',
  password: 'test',
  rootPath: '/书架',
  syncFolder: 'readest',
};
const root = '/书架/readest';
const library = `${root}/library.json`;
const config = `${root}/books/a/config.json`;
const fetch = vi.fn<typeof globalThis.fetch>();
const tagged = (text: string, etag: string) => new Response(text, { headers: { ETag: etag } });
const validators = () =>
  fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get('If-None-Match'));

beforeEach(() => {
  fetch.mockReset();
  vi.stubGlobal('fetch', fetch);
});
afterEach(() => vi.unstubAllGlobals());

test.each([
  library,
  `${root}/resume.json`,
  config,
  `${root}/fonts.json`,
])('coalesces GETs, revalidates %s and accepts changed content of the same size', async (path) => {
  const provider = createWebDAVProvider(settings);
  fetch
    .mockResolvedValueOnce(tagged('one', 'W/"v1"'))
    .mockResolvedValueOnce(new Response(null, { status: 304 }))
    .mockResolvedValueOnce(tagged('two', '"v2"'))
    .mockResolvedValueOnce(new Response(null, { status: 304 }));
  expect(await Promise.all([provider.readText(path), provider.readText(path)])).toEqual([
    'one',
    'one',
  ]);
  expect(await provider.readText(path)).toBe('one');
  expect(await provider.readText(path)).toBe('two');
  expect(await provider.readText(path)).toBe('two');
  expect(validators()).toEqual([null, 'W/"v1"', 'W/"v1"', '"v2"']);
  for (const [, init] of fetch.mock.calls) {
    expect(init?.method).toBe('GET');
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Basic ${btoa('alice:test')}`);
  }
});

test('isolates overlapping reads and validators by provider and path', async () => {
  const alice = createWebDAVProvider(settings);
  const bob = createWebDAVProvider({ ...settings, username: 'bob' });
  fetch
    .mockResolvedValueOnce(tagged('Alice', '"a"'))
    .mockResolvedValueOnce(tagged('Bob', '"b"'))
    .mockResolvedValueOnce(tagged('page 3', '"c"'))
    .mockResolvedValueOnce(new Response(null, { status: 304 }))
    .mockResolvedValueOnce(new Response(null, { status: 304 }));
  const results = await Promise.all([
    alice.readText(library),
    bob.readText(library),
    alice.readText(config),
  ]);
  expect(results).toEqual(['Alice', 'Bob', 'page 3']);
  expect(await bob.readText(library)).toBe('Bob');
  expect(await alice.readText(library)).toBe('Alice');
  expect(validators()).toEqual([null, null, null, '"b"', '"a"']);
});

test('forgets missing, untagged, uncacheable and oversized copies', async () => {
  const provider = createWebDAVProvider(settings);
  fetch
    .mockResolvedValueOnce(tagged('index', '"v1"'))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response('back'))
    .mockResolvedValueOnce(tagged('wildcard', '*'))
    .mockResolvedValueOnce(
      new Response('private', { headers: { 'Cache-Control': 'private, no-store', ETag: '"v2"' } }),
    )
    .mockResolvedValueOnce(tagged('a'.repeat(5 * 1024 * 1024), '"big"'))
    .mockResolvedValueOnce(new Response('new'));
  expect(await provider.readText(library)).toBe('index');
  expect(await provider.readText(library)).toBeNull();
  for (const text of ['back', 'wildcard', 'private']) {
    expect(await provider.readText(library)).toBe(text);
  }
  expect(await provider.readText(library)).toHaveLength(5 * 1024 * 1024);
  expect(await provider.readText(library)).toBe('new');
  expect(validators()).toEqual([null, '"v1"', null, null, null, null, null]);
});

test('does not retain arbitrary JSON sidecars or files outside the configured tree', async () => {
  const provider = createWebDAVProvider(settings);
  for (const path of [`${root}/books/a/tts/config.json`, '/another/library.json']) {
    fetch
      .mockResolvedValueOnce(tagged('a', '"first"'))
      .mockResolvedValueOnce(tagged('b', '"next"'));
    expect(await provider.readText(path)).toBe('a');
    expect(await provider.readText(path)).toBe('b');
  }
  expect(validators()).toEqual([null, null, null, null]);
});

test.each([
  401, 403, 503,
])('shares the %i failure without serving stale text or retrying', async (status) => {
  const provider = createWebDAVProvider(settings);
  fetch
    .mockResolvedValueOnce(tagged('private', '"v1"'))
    .mockResolvedValueOnce(new Response(null, { status }))
    .mockResolvedValueOnce(tagged('restored', '"v2"'));
  await provider.readText(config);
  const failed = await Promise.allSettled([provider.readText(config), provider.readText(config)]);
  for (const result of failed) {
    expect(result).toMatchObject({
      status: 'rejected',
      reason: { status, code: status === 503 ? 'UNKNOWN' : 'AUTH_FAILED' },
    });
  }
  expect(await provider.readText(config)).toBe('restored');
  expect(validators()).toEqual([null, '"v1"', null]);
});

test.each(['CORS', '412'])('falls back once after %s rejects conditional GETs', async (failure) => {
  const provider = createWebDAVProvider(settings);
  fetch.mockResolvedValueOnce(tagged('old', '"v1"'));
  if (failure === 'CORS') fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  else fetch.mockResolvedValueOnce(new Response(null, { status: 412 }));
  fetch.mockResolvedValueOnce(tagged('fresh', '"v2"')).mockResolvedValueOnce(new Response('new'));
  expect(await provider.readText(config)).toBe('old');
  expect(await provider.readText(config)).toBe('fresh');
  expect(await provider.readText(config)).toBe('new');
  expect(validators()).toEqual([null, '"v1"', null, null]);
});

test('invalidates successful writes and directory deletes without dropping siblings', async () => {
  const provider = createWebDAVProvider(settings);
  const other = `${root}/books/ab/config.json`;
  fetch
    .mockResolvedValueOnce(tagged('page 1', '"a"'))
    .mockResolvedValueOnce(tagged('page 5', '"b"'))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(tagged('page 2', '"a2"'))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 304 }));
  await provider.readText(config);
  await provider.readText(other);
  await provider.writeText(config, 'page 2');
  expect(await provider.readText(config)).toBe('page 2');
  await provider.deleteDir(`${root}/books/a/`);
  expect(await provider.readText(config)).toBeNull();
  expect(await provider.readText(other)).toBe('page 5');
  expect(validators()).toEqual([null, null, null, null, null, null, '"b"']);
});

test('a late GET cannot overwrite a newer read after a write', async () => {
  const provider = createWebDAVProvider(settings);
  const delayed = Promise.withResolvers<Response>();
  fetch
    .mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(tagged('new', '"v2"'))
    .mockResolvedValueOnce(new Response(null, { status: 304 }));
  const first = provider.readText(config);
  await provider.writeBinary(config, new ArrayBuffer(0));
  expect(await provider.readText(config)).toBe('new');
  delayed.resolve(tagged('old', '"v1"'));
  expect(await first).toBe('new');
  expect(await provider.readText(config)).toBe('new');
  expect(validators()).toEqual([null, null, null, '"v2"']);
});
