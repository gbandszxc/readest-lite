// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const bridge = vi.hoisted(() => ({
  getSecureItem: vi.fn(),
  setSecureItem: vi.fn(),
}));
vi.mock('@/utils/bridge', () => bridge);
// Every case runs inside the native app; only iOS has a device-bound keychain.
vi.mock('@/services/environment', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  isTauriAppPlatform: () => true,
}));

import { SETTINGS_FILENAME } from '@/services/constants';
import type { Context } from '@/services/settingsService';
import type { SystemSettings } from '@/types/settings';
import type { FileSystem } from '@/types/system';

const STORED_ID = 'stored-replica-id';

const makeFs = (stored?: Record<string, unknown>) => {
  const files = new Map<string, string>();
  if (stored) files.set(SETTINGS_FILENAME, JSON.stringify({ version: 1, ...stored }));
  const fs = {
    readFile: async (path: string) => {
      const value = files.get(path);
      if (value === undefined) throw new Error(`ENOENT: ${path}`);
      return value;
    },
    writeFile: async (path: string, _base: unknown, content: string) => {
      files.set(path, content);
    },
    getPrefix: async () => 'Books',
  } as unknown as FileSystem;
  const persisted = () => JSON.parse(files.get(SETTINGS_FILENAME)!) as SystemSettings;
  return { fs, persisted };
};

const ctx = (fs: FileSystem, isIOSApp = true): Context => ({
  fs,
  isMobile: true,
  isDesktopApp: false,
  isEink: false,
  isAppDataSandbox: false,
  isIOSApp,
});

const keychain = (value?: string) => bridge.getSecureItem.mockResolvedValue(value ? { value } : {});

// The keychain check runs once per app session, so each case loads a fresh
// settings module.
const loadSettings = async (context: Context) => {
  const settingsService = await import('@/services/settingsService');
  return settingsService.loadSettings(context);
};

const expectStoredId = (settings: SystemSettings) => {
  expect(settings.replicaDeviceId).toBe(STORED_ID);
};

const expectFreshId = (settings: SystemSettings) => {
  expect(settings.replicaDeviceId).toMatch(/^[0-9a-f-]{36}$/);
  expect(settings.replicaDeviceId).not.toBe(STORED_ID);
};

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  bridge.setSecureItem.mockResolvedValue({ success: true });
  localStorage.clear();
});

describe('loadSettings device identity on iOS (#7558)', () => {
  it('keeps the stored ID on the first launch after an update, and anchors the device', async () => {
    keychain();
    const { fs, persisted } = makeFs({ replicaDeviceId: STORED_ID });

    const settings = await loadSettings(ctx(fs));

    expectStoredId(settings);
    expect(bridge.setSecureItem).toHaveBeenCalledWith(
      expect.objectContaining({ deviceBound: true, value: settings.deviceAnchor }),
    );
    expect(persisted().deviceAnchor).toBe(settings.deviceAnchor);
  });

  it('adopts the anchor a previous install left in the keychain', async () => {
    keychain('anchor-from-earlier-install');
    const { fs } = makeFs();

    const settings = await loadSettings(ctx(fs));

    expect(settings.deviceAnchor).toBe('anchor-from-earlier-install');
    expect(bridge.setSecureItem).not.toHaveBeenCalled();
  });

  it('keeps the stored ID when the keychain holds the same anchor (same device)', async () => {
    keychain('this-device');
    const { fs } = makeFs({ replicaDeviceId: STORED_ID, deviceAnchor: 'this-device' });

    const settings = await loadSettings(ctx(fs));

    expectStoredId(settings);
    expect(bridge.setSecureItem).not.toHaveBeenCalled();
  });

  it('mints a fresh ID when settings.json came from another device', async () => {
    keychain();
    const { fs, persisted } = makeFs({
      replicaDeviceId: STORED_ID,
      deviceAnchor: 'old-iphone',
      libraryColumns: 5,
    });

    const settings = await loadSettings(ctx(fs));

    expectFreshId(settings);
    // Only the identity changes; the rest of the settings move with the user.
    expect(settings.libraryColumns).toBe(5);
    expect(settings.deviceAnchor).not.toBe('old-iphone');
    expect(bridge.setSecureItem).toHaveBeenCalledWith(
      expect.objectContaining({ deviceBound: true, value: settings.deviceAnchor }),
    );
    const saved = persisted();
    expect(saved.deviceAnchor).toBe(settings.deviceAnchor);
    expect(saved.replicaDeviceId).toBe(settings.replicaDeviceId);
  });

  it('mints a fresh ID and adopts the anchor of a device that had Readest before', async () => {
    keychain('new-iphone');
    const { fs } = makeFs({ replicaDeviceId: STORED_ID, deviceAnchor: 'old-iphone' });

    const settings = await loadSettings(ctx(fs));

    expectFreshId(settings);
    expect(settings.deviceAnchor).toBe('new-iphone');
    expect(bridge.setSecureItem).not.toHaveBeenCalled();
  });

  it('keeps the stored ID when the anchor write fails, so it is not replaced every launch', async () => {
    keychain();
    bridge.setSecureItem.mockResolvedValue({ success: false, error: 'OSStatus -34018' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { fs } = makeFs({ replicaDeviceId: STORED_ID, deviceAnchor: 'old-iphone' });

    const settings = await loadSettings(ctx(fs));

    expectStoredId(settings);
    expect(settings.deviceAnchor).toBe('old-iphone');
    warn.mockRestore();
  });

  it('keeps the stored ID when the keychain cannot be read', async () => {
    bridge.getSecureItem.mockResolvedValue({ error: 'OSStatus -25308' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { fs } = makeFs({ replicaDeviceId: STORED_ID, deviceAnchor: 'old-iphone' });

    const settings = await loadSettings(ctx(fs));

    expectStoredId(settings);
    expect(bridge.setSecureItem).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('gives overlapping loads one identity and reads the keychain once', async () => {
    keychain();
    const { fs } = makeFs({ replicaDeviceId: STORED_ID, deviceAnchor: 'old-iphone' });
    const settingsService = await import('@/services/settingsService');

    const [a, b] = await Promise.all([
      settingsService.loadSettings(ctx(fs)),
      settingsService.loadSettings(ctx(fs)),
    ]);
    const c = await settingsService.loadSettings(ctx(fs));

    expectFreshId(a);
    for (const other of [b, c]) {
      expect(other.deviceAnchor).toBe(a.deviceAnchor);
      expect(other.replicaDeviceId).toBe(a.replicaDeviceId);
    }
    expect(bridge.getSecureItem).toHaveBeenCalledTimes(1);
  });

  it('does not touch the keychain outside iOS', async () => {
    const { fs } = makeFs({ replicaDeviceId: STORED_ID, deviceAnchor: 'old-iphone' });

    const settings = await loadSettings(ctx(fs, false));

    expectStoredId(settings);
    expect(bridge.getSecureItem).not.toHaveBeenCalled();
    expect(bridge.setSecureItem).not.toHaveBeenCalled();
  });

  it('strips removed sync/account settings from an older settings.json', async () => {
    const { fs, persisted } = makeFs({
      replicaDeviceId: STORED_ID,
      kosync: { deviceId: 'old-kosync' },
      bookorbit: { enabled: true },
      readestCloud: { enabled: true },
      syncCategories: { progress: true },
    });

    await loadSettings(ctx(fs, false));

    const saved = persisted() as unknown as Record<string, unknown>;
    expect(saved['kosync']).toBeUndefined();
    expect(saved['bookorbit']).toBeUndefined();
    expect(saved['readestCloud']).toBeUndefined();
    expect(saved['syncCategories']).toBeUndefined();
    expect(saved['replicaDeviceId']).toBe(STORED_ID);
  });
});

describe('local user identity helpers', () => {
  it('prefers the settings device ID, then the legacy local user, then "local"', async () => {
    const { getLegacyUserId, getLocalUserId } = await import('@/services/deviceIdentity');

    expect(getLocalUserId({ replicaDeviceId: 'dev-1' })).toBe('dev-1');
    expect(getLocalUserId()).toBe('local');

    localStorage.setItem('user', JSON.stringify({ id: 'legacy-user' }));
    expect(getLegacyUserId()).toBe('legacy-user');
    expect(getLocalUserId()).toBe('legacy-user');
    expect(getLocalUserId({ replicaDeviceId: 'dev-1' })).toBe('dev-1');
  });

  it('ignores malformed legacy local storage', async () => {
    const { getLegacyUserId } = await import('@/services/deviceIdentity');
    localStorage.setItem('user', '{not json');
    expect(getLegacyUserId()).toBe('');
  });
});
