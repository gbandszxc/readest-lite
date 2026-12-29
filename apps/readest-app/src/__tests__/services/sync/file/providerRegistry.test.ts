// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';

const webdavClient = vi.hoisted(() => ({ checkConnection: vi.fn(), headFile: vi.fn() }));
vi.mock('@/services/sync/providers/webdav/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/sync/providers/webdav/client')>()),
  ...webdavClient,
}));

import {
  checkFileSyncBackend,
  createFileSyncProvider,
  resetFileSyncProviderCache,
} from '@/services/sync/file/providerRegistry';
import type { WebDAVSettings } from '@/types/settings';

const webdav: WebDAVSettings = {
  enabled: true,
  serverUrl: 'https://dav.example.com',
  username: 'u',
  password: 'p',
  rootPath: '/',
};

afterEach(() => {
  vi.clearAllMocks();
  resetFileSyncProviderCache();
});

const mockMissingIndex = () => {
  webdavClient.headFile.mockResolvedValue(null);
};

describe('checkFileSyncBackend', () => {
  const rootGone = {
    enabled: true,
    serverUrl: 'http://dav',
    username: 'u',
    password: 'p',
    rootPath: '/books',
  } as WebDAVSettings;

  test('fails when the WebDAV root is gone, which looks like a missing index', async () => {
    mockMissingIndex();
    webdavClient.checkConnection.mockResolvedValue({
      success: false,
      status: 404,
      code: 'ROOT_NOT_FOUND',
    });
    await expect(checkFileSyncBackend('webdav', { webdav: rootGone })).rejects.toThrow(
      'Root directory not found',
    );
  });

  test('checks the full saved path without creating it when the index is absent', async () => {
    mockMissingIndex();
    webdavClient.checkConnection.mockResolvedValue({ success: false, code: 'NOT_DIRECTORY' });
    const settings = { webdav: { ...rootGone, syncFolder: 'readest' } };
    await expect(checkFileSyncBackend('webdav', settings)).resolves.toBe(false);
    expect(webdavClient.checkConnection).toHaveBeenCalledWith(expect.anything(), '/books/readest');
  });

  test('passes a WebDAV root with no library index yet', async () => {
    mockMissingIndex();
    webdavClient.checkConnection.mockResolvedValue({ success: true, status: 207 });
    await expect(checkFileSyncBackend('webdav', { webdav: rootGone })).resolves.toBe(true);
  });
});

describe('createFileSyncProvider', () => {
  test('builds a WebDAV provider and memoises by connection settings', async () => {
    const first = await createFileSyncProvider('webdav', { webdav });
    expect(first?.rootPath).toBe('/');
    const second = await createFileSyncProvider('webdav', { webdav });
    expect(second).toBe(first);
    const third = await createFileSyncProvider('webdav', {
      webdav: { ...webdav, password: 'other' },
    });
    expect(third).not.toBe(first);
  });

  test('returns null without WebDAV settings', async () => {
    expect(await createFileSyncProvider('webdav', {})).toBeNull();
  });
});
