// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { checkConnection, getFile, mkdir } from '@/services/sync/providers/webdav/client';

const config = { serverUrl: 'https://dav.jianguoyun.com/dav/', username: 'test', password: 'test' };
const collection = '<d:resourcetype><d:collection/></d:resourcetype>';

afterEach(() => vi.unstubAllGlobals());

test('tests without writing, then creates missing folders in order under /dav/ on save', async () => {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string, { method }: RequestInit) => {
    const path = decodeURIComponent(new URL(url).pathname);
    calls.push(method + ' ' + path);
    if (method === 'MKCOL') return new Response(null, { status: 201 });
    if (path === '/dav/') return new Response(collection, { status: 207 });
    return new Response(null, { status: path === '/dav/书架' ? 404 : 409 });
  });
  const path = '/书架/readest';
  expect(await checkConnection(config, path)).toMatchObject({ success: true });
  expect(calls).toEqual(['PROPFIND /dav/书架/readest', 'PROPFIND /dav/书架', 'PROPFIND /dav/']);
  expect(await checkConnection(config, path, true)).toMatchObject({ success: true });
  expect(calls.slice(6)).toEqual(['MKCOL /dav/书架', 'MKCOL /dav/书架/readest']);
});

test('accepts MKCOL 409 only for a confirmed collection', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(new Response(collection, { status: 207 }))
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(new Response('<d:resourcetype/>', { status: 207 }));
  vi.stubGlobal('fetch', fetch);
  await expect(mkdir(config, '/readest')).resolves.toBeUndefined();
  await expect(mkdir(config, '/other')).rejects.toMatchObject({ status: 409 });
});

test('refuses to save a file as the sync folder', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('<d:resourcetype/>', { status: 207 }));
  vi.stubGlobal('fetch', fetch);
  expect(await checkConnection(config, '/file', true)).toMatchObject({
    success: false,
    code: 'NOT_DIRECTORY',
  });
  expect(fetch).toHaveBeenCalledOnce();
});

test('an index conflict is not a first sync unless the parent is confirmed missing', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(new Response(collection, { status: 207 }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 })),
  );
  await expect(getFile(config, '/readest/library.json')).rejects.toMatchObject({ status: 409 });
  await expect(getFile(config, '/readest/library.json')).resolves.toBeNull();
});
