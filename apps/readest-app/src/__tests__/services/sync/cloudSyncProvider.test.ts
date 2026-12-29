// @vitest-environment node
import { describe, expect, test } from 'vitest';
import {
  applySyncBooksAutoEnable,
  cloudProviderDisplayName,
  getActiveFileSyncBackends,
  getEnabledFileSyncBackends,
  settingsKeyForBackend,
  withConnectionForgotten,
} from '@/services/sync/cloudSyncProvider';
import { DEFAULT_WEBDAV_SETTINGS } from '@/services/constants';
import type { SystemSettings } from '@/types/settings';

const settings = (webdav: Partial<SystemSettings['webdav']> = {}): SystemSettings =>
  ({
    webdav: { ...DEFAULT_WEBDAV_SETTINGS, ...webdav },
  }) as SystemSettings;

describe('WebDAV-only sync provider', () => {
  test('enabled and active backends are webdav or empty', () => {
    expect(getEnabledFileSyncBackends(settings())).toEqual([]);
    expect(getActiveFileSyncBackends(settings())).toEqual([]);
    const on = settings({ enabled: true });
    expect(getEnabledFileSyncBackends(on)).toEqual(['webdav']);
    expect(getActiveFileSyncBackends(on)).toEqual(['webdav']);
  });

  test('settings key and display name', () => {
    expect(settingsKeyForBackend('webdav')).toBe('webdav');
    expect(cloudProviderDisplayName('webdav')).toBe('WebDAV');
  });

  test('forget clears server address and login but keeps enabled/device/sub-toggles', () => {
    const before = settings({
      enabled: true,
      serverUrl: 'https://dav.example',
      username: 'u',
      password: 'p',
      rootPath: '/books',
      deviceId: 'dev-1',
      syncProgress: false,
      syncNotes: true,
      syncBooks: true,
    });
    const after = withConnectionForgotten(before, 'webdav');
    expect(after.webdav).toMatchObject({
      enabled: true,
      serverUrl: '',
      username: '',
      password: '',
      rootPath: '/',
      deviceId: 'dev-1',
      syncProgress: false,
      syncNotes: true,
      syncBooks: true,
    });
  });

  test('migration leaves book uploads off for an inactive WebDAV connection', () => {
    const current = settings({ enabled: false, syncBooks: false });
    expect(applySyncBooksAutoEnable(current)).toBe(false);
    expect(current.webdav.syncBooks).toBe(false);
  });

  test('syncBooks auto-enable is idempotent when WebDAV is enabled', () => {
    const current = settings({ enabled: true, syncBooks: false });
    expect(applySyncBooksAutoEnable(current)).toBe(true);
    expect(current.webdav.syncBooks).toBe(true);
    expect(applySyncBooksAutoEnable(current)).toBe(false);
  });
});
