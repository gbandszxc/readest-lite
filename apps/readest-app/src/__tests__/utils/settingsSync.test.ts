// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { SystemSettings } from '@/types/settings';

vi.mock('@tauri-apps/api/event', () => ({
  emit: vi.fn().mockResolvedValue(undefined),
  listen: vi.fn(),
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: vi.fn(() => ({ label: 'main' })),
}));
vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: vi.fn(() => true),
  isWebAppPlatform: vi.fn(() => false),
}));

import { emit } from '@tauri-apps/api/event';
import { DEFAULT_SYSTEM_SETTINGS, DEFAULT_WEBDAV_SETTINGS } from '@/services/constants';
import {
  broadcastGlobalSettings,
  mergeSyncedGlobalSettings,
  type SettingsSyncPayload,
} from '@/utils/settingsSync';

const base = (over: Partial<SystemSettings> = {}): SystemSettings =>
  ({
    ...DEFAULT_SYSTEM_SETTINGS,
    // The merge only needs the two scalar fields for this assertion.
    webdav: {
      ...DEFAULT_WEBDAV_SETTINGS,
      enabled: false,
      serverUrl: 'https://dav.example',
      username: 'alice',
      password: 'secret',
      lastSyncedAt: 42,
    },
    lastOpenBooks: ['book-local'],
    screenBrightness: 0.42,
    alwaysOnTop: false,
    globalViewSettings: { defaultFontSize: 16 },
    ...over,
  }) as unknown as SystemSettings;

describe('mergeSyncedGlobalSettings', () => {
  test('adopts top-level and global settings from disk', () => {
    const local = base({ libraryColumns: 3, globalViewSettings: { defaultFontSize: 16 } as never });
    const disk = base({ libraryColumns: 5, globalViewSettings: { defaultFontSize: 20 } as never });
    const merged = mergeSyncedGlobalSettings(local, disk, {});
    expect(merged.libraryColumns).toBe(5);
    expect(merged.globalViewSettings).toEqual({ defaultFontSize: 20 });
  });

  test('keeps per-window fields from the local copy', () => {
    const local = base({ lastOpenBooks: ['local'], alwaysOnTop: false, screenBrightness: 0.2 });
    const disk = base({ lastOpenBooks: ['other'], alwaysOnTop: true, screenBrightness: 0.9 });
    const merged = mergeSyncedGlobalSettings(local, disk, {});
    expect(merged.lastOpenBooks).toEqual(['local']);
    expect(merged.alwaysOnTop).toBe(false);
    expect(merged.screenBrightness).toBe(0.2);
  });

  test('adopts the WebDAV connection from disk but keeps the local selection', () => {
    const local = base();
    const disk = base({
      webdav: {
        ...local.webdav,
        enabled: true,
        serverUrl: 'https://new.example',
        password: 'remote-secret',
        lastSyncedAt: 99,
      },
    });
    const merged = mergeSyncedGlobalSettings(local, disk, {});
    expect(merged.webdav.serverUrl).toBe('https://new.example');
    expect(merged.webdav.password).toBe('remote-secret');
    expect(merged.webdav.enabled).toBe(false);
    expect(merged.webdav.lastSyncedAt).toBe(42);
  });

  test('applies WebDAV selection only when the payload says it changed', () => {
    const merged = mergeSyncedGlobalSettings(base(), base(), {
      cloudSyncProviders: { webdav: { enabled: true, providerSelectedAt: 99 } },
    });
    expect(merged.webdav.enabled).toBe(true);
    expect(merged.webdav.providerSelectedAt).toBe(99);
    expect(merged.webdav.password).toBe('secret');
  });

  test('resets a forgotten WebDAV connection but keeps per-device fields', () => {
    const local = base({
      webdav: {
        ...DEFAULT_WEBDAV_SETTINGS,
        serverUrl: 'https://dav.example',
        username: 'alice',
        password: 'secret',
        rootPath: '/Books',
        deviceId: 'dev-1',
        lastSyncedAt: 42,
      },
    });
    const merged = mergeSyncedGlobalSettings(local, local, { forgottenConnection: 'webdav' });
    expect(merged.webdav).toMatchObject({
      serverUrl: '',
      username: '',
      password: '',
      rootPath: '/',
      deviceId: 'dev-1',
      lastSyncedAt: 42,
    });
  });

  test('does not mutate inputs', () => {
    const local = base();
    const disk = base({ libraryColumns: 5 });
    const merged = mergeSyncedGlobalSettings(local, disk, {});
    expect(merged).not.toBe(local);
    expect(merged).not.toBe(disk);
    expect(local.libraryColumns).not.toBe(5);
  });
});

describe('broadcastGlobalSettings', () => {
  beforeEach(() => vi.mocked(emit).mockClear());

  test('carries no settings content, only WebDAV flags and forget events', async () => {
    await broadcastGlobalSettings(
      base({
        webdav: {
          ...DEFAULT_WEBDAV_SETTINGS,
          enabled: true,
          password: 'hunter2',
          lastSyncedAt: 999,
        },
      }),
      { includeCloudSyncProviders: true },
    );
    const payload = vi.mocked(emit).mock.calls[0]![1] as SettingsSyncPayload;
    expect(payload.cloudSyncProviders).toEqual({
      webdav: { enabled: true, providerSelectedAt: undefined },
    });
    expect(JSON.stringify(payload)).not.toContain('hunter2');
    expect(JSON.stringify(payload)).not.toContain('lastSyncedAt');
  });

  test('names a forgotten WebDAV connection', async () => {
    await broadcastGlobalSettings(base(), { forgottenConnection: 'webdav' });
    const payload = vi.mocked(emit).mock.calls[0]![1] as SettingsSyncPayload;
    expect(payload.forgottenConnection).toBe('webdav');
  });
});
