// @vitest-environment node
import { describe, expect, test, vi, beforeEach } from 'vitest';

vi.mock('@/utils/settingsSync', () => ({
  broadcastGlobalSettings: vi.fn(),
}));

import {
  forgetCloudProviderConnection,
  persistCloudProviderEnabled,
  withCloudProviderEnabled,
} from '@/services/sync/cloudSyncActivation';
import { useSettingsStore } from '@/store/settingsStore';
import { broadcastGlobalSettings } from '@/utils/settingsSync';
import type { SystemSettings } from '@/types/settings';
import type { EnvConfigType } from '@/services/environment';

const mockBroadcastGlobalSettings = vi.mocked(broadcastGlobalSettings);

const webdavSettings = (overrides: Partial<SystemSettings['webdav']> = {}) =>
  ({
    enabled: false,
    serverUrl: 'https://dav.example',
    username: 'alice',
    password: 'hunter2',
    rootPath: '/Books',
    ...overrides,
  }) as SystemSettings['webdav'];

describe('withCloudProviderEnabled', () => {
  test('enabling WebDAV stamps syncBooks and providerSelectedAt on the off-to-on edge', () => {
    const settings = { version: 1, webdav: webdavSettings() } as SystemSettings;
    const next = withCloudProviderEnabled(settings, 'webdav', true);

    expect(next.webdav.enabled).toBe(true);
    expect(next.webdav.syncBooks).toBe(true);
    expect(next.webdav.providerSelectedAt).toBeTruthy();
  });

  test('a later reactivation keeps an explicit syncBooks opt-out', () => {
    const optedOut = {
      version: 1,
      webdav: webdavSettings({
        enabled: true,
        syncBooks: false,
        providerSelectedAt: 1_700_000_000_000,
      }),
    } as SystemSettings;
    const next = withCloudProviderEnabled(optedOut, 'webdav', true);

    expect(next.webdav.enabled).toBe(true);
    expect(next.webdav.syncBooks).toBe(false);
  });

  test('reconnecting a WebDAV server selected before keeps its syncBooks opt-out', () => {
    const reconnecting = {
      version: 1,
      webdav: webdavSettings({
        enabled: false,
        syncBooks: false,
        providerSelectedAt: 1_700_000_000_000,
      }),
    } as SystemSettings;

    const next = withCloudProviderEnabled(reconnecting, 'webdav', true);

    expect(next.webdav.enabled).toBe(true);
    expect(next.webdav.syncBooks).toBe(false);
    // The stamp still tracks the most recent selection on this device.
    expect(next.webdav.providerSelectedAt).toBeGreaterThan(1_700_000_000_000);
  });

  test('disabling keeps the saved connection so reconnecting is one click', () => {
    const connected = {
      version: 1,
      webdav: webdavSettings({ enabled: true }),
    } as SystemSettings;
    const next = withCloudProviderEnabled(connected, 'webdav', false);

    expect(next.webdav.enabled).toBe(false);
    expect(next.webdav.serverUrl).toBe('https://dav.example');
    expect(next.webdav.password).toBe('hunter2');
  });
});

describe('persistCloudProviderEnabled', () => {
  beforeEach(() => {
    useSettingsStore.setState({ settings: {} as SystemSettings });
    mockBroadcastGlobalSettings.mockClear();
  });

  const makeEnvConfig = (
    saveSettings: (settings: SystemSettings) => Promise<void>,
    loadSettings?: () => Promise<SystemSettings>,
  ): EnvConfigType =>
    ({
      getAppService: vi.fn().mockResolvedValue({ saveSettings, loadSettings }),
    }) as unknown as EnvConfigType;

  test('hydrates the store, persists, and broadcasts with the provider flags included', async () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const envConfig = makeEnvConfig(saveSettings);
    useSettingsStore.setState({
      settings: { version: 1, webdav: webdavSettings() } as unknown as SystemSettings,
    });

    const next = await persistCloudProviderEnabled(envConfig, 'webdav', true);

    expect(useSettingsStore.getState().settings.webdav.enabled).toBe(true);
    expect(saveSettings).toHaveBeenCalledWith(next);
    expect(mockBroadcastGlobalSettings).toHaveBeenCalledWith(next, {
      includeCloudSyncProviders: true,
    });
  });

  test('loads settings from the app service when the store was never hydrated', async () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const loadSettings = vi
      .fn()
      .mockResolvedValue({ version: 1, webdav: webdavSettings() } as unknown as SystemSettings);
    const envConfig = makeEnvConfig(saveSettings, loadSettings);

    const next = await persistCloudProviderEnabled(envConfig, 'webdav', true);

    expect(loadSettings).toHaveBeenCalled();
    expect(useSettingsStore.getState().settings.webdav.enabled).toBe(true);
    expect(saveSettings).toHaveBeenCalledWith(next);
    expect(mockBroadcastGlobalSettings).toHaveBeenCalledWith(next, {
      includeCloudSyncProviders: true,
    });
  });

  test('mutate runs before the toggle, so a connect flow supplying credentials still activates syncBooks', async () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const envConfig = makeEnvConfig(saveSettings);
    useSettingsStore.setState({
      settings: {
        version: 1,
        webdav: webdavSettings({ enabled: false, syncBooks: false }),
      } as unknown as SystemSettings,
    });

    // mutate supplies credentials while leaving enabled false. When the toggle
    // runs after it, the off-to-on edge sets syncBooks true and stamps the
    // provider selection.
    const next = await persistCloudProviderEnabled(envConfig, 'webdav', true, (settings) => ({
      ...settings,
      webdav: {
        ...settings.webdav,
        serverUrl: 'https://dav.example.com',
        username: 'alice',
        password: 'hunter2',
        rootPath: '/Readest',
        syncBooks: false,
      },
    }));

    expect(next.webdav.serverUrl).toBe('https://dav.example.com');
    expect(next.webdav.password).toBe('hunter2');
    expect(next.webdav.enabled).toBe(true);
    expect(next.webdav.syncBooks).toBe(true);
    expect(next.webdav.providerSelectedAt).toBeTruthy();
  });

  test('disconnecting leaves the saved server address and credentials', async () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const envConfig = makeEnvConfig(saveSettings);
    useSettingsStore.setState({
      settings: { version: 1, webdav: webdavSettings({ enabled: true }) } as SystemSettings,
    });

    const next = await persistCloudProviderEnabled(envConfig, 'webdav', false);

    expect(next.webdav.enabled).toBe(false);
    expect(next.webdav.serverUrl).toBe('https://dav.example');
    expect(next.webdav.username).toBe('alice');
    expect(next.webdav.password).toBe('hunter2');
  });
});

describe('forgetCloudProviderConnection', () => {
  test('resets the WebDAV connection, keeps per-device state, and tells other windows', async () => {
    const perDevice = { enabled: false, deviceId: 'dev-1', syncBooks: false, lastSyncedAt: 42 };
    const saved = {
      serverUrl: 'https://dav.example',
      username: 'alice',
      password: 'hunter2',
      rootPath: '/Books',
    };
    const forgotten = { serverUrl: '', username: '', password: '', rootPath: '/' };
    useSettingsStore.setState({
      settings: {
        version: 1,
        webdav: { ...perDevice, ...saved },
      } as unknown as SystemSettings,
    });
    mockBroadcastGlobalSettings.mockClear();
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const envConfig = {
      getAppService: vi.fn().mockResolvedValue({ saveSettings }),
    } as unknown as EnvConfigType;

    const next = await forgetCloudProviderConnection(envConfig, 'webdav');

    expect(next.webdav).toEqual({ ...perDevice, ...forgotten });
    expect(useSettingsStore.getState().settings).toBe(next);
    expect(saveSettings).toHaveBeenCalledWith(next);
    expect(mockBroadcastGlobalSettings).toHaveBeenCalledWith(next, {
      includeCloudSyncProviders: true,
      forgottenConnection: 'webdav',
    });
  });
});
