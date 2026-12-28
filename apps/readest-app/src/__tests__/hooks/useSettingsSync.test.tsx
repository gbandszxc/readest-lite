// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { SystemSettings } from '@/types/settings';
import type { SettingsSyncPayload } from '@/utils/settingsSync';

let onBroadcast: ((event: { payload: SettingsSyncPayload }) => void) | undefined;
vi.mock('@tauri-apps/api/event', () => ({
  emit: vi.fn().mockResolvedValue(undefined),
  listen: vi.fn(async (_event: string, handler: typeof onBroadcast) => {
    onBroadcast = handler;
    return () => {};
  }),
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: vi.fn(() => ({ label: 'reader-1' })),
}));
vi.mock('@/services/environment', () => ({ isTauriAppPlatform: vi.fn(() => true) }));

const loadSettings = vi.fn<() => Promise<SystemSettings>>();
const saveSettings = vi.fn<(settings: SystemSettings) => Promise<void>>();
const envConfig = { getAppService: async () => ({ loadSettings, saveSettings }) };
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig }) }));

import { DEFAULT_SYSTEM_SETTINGS } from '@/services/constants';
import { useSettingsSync } from '@/hooks/useSettingsSync';
import { useSettingsStore } from '@/store/settingsStore';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import { useCustomFontStore } from '@/store/customFontStore';
import { useCustomOPDSStore } from '@/store/customOPDSStore';
import { createFileSyncProvider } from '@/services/sync/file/providerRegistry';

const readerWindow = {
  ...DEFAULT_SYSTEM_SETTINGS,
  libraryColumns: 3,
  openBookInNewWindow: true,
  dictionarySettings: { providerOrder: ['builtin'] },
  opdsCatalogs: [],
  lastOpenBooks: ['book-in-this-window'],
  alwaysOnTop: false,
  readwise: { ...DEFAULT_SYSTEM_SETTINGS.readwise, accessToken: '', lastSyncedAt: 100 },
  webdav: {
    ...DEFAULT_SYSTEM_SETTINGS.webdav,
    enabled: false,
    serverUrl: '',
    lastSyncedAt: 100,
  },
  globalViewSettings: { defaultFontSize: 16 },
  globalReadSettings: { sideBarWidth: '15%' },
} as unknown as SystemSettings;

const onDisk = {
  ...readerWindow,
  libraryColumns: 5,
  openBookInNewWindow: false,
  dictionarySettings: { providerOrder: ['wiktionary', 'builtin'] },
  opdsCatalogs: [{ id: 'catalog', name: 'Catalog', url: 'https://opds.example.com' }],
  lastOpenBooks: ['book-in-another-window'],
  alwaysOnTop: true,
  readwise: { ...DEFAULT_SYSTEM_SETTINGS.readwise, accessToken: 'token', lastSyncedAt: 200 },
  webdav: {
    ...DEFAULT_SYSTEM_SETTINGS.webdav,
    enabled: true,
    serverUrl: 'https://dav.example.com',
    lastSyncedAt: 200,
  },
} as unknown as SystemSettings;

const receive = async (payload: Partial<SettingsSyncPayload> = {}) => {
  await waitFor(() => expect(onBroadcast).toBeDefined());
  await act(async () => {
    onBroadcast!({ payload: { sourceLabel: 'main', ...payload } as SettingsSyncPayload });
  });
};

describe('useSettingsSync', () => {
  beforeEach(() => {
    onBroadcast = undefined;
    loadSettings.mockReset().mockResolvedValue(onDisk);
    saveSettings.mockReset().mockResolvedValue();
    useSettingsStore.setState({ settings: readerWindow });
    useCustomOPDSStore.setState({ loadCustomOPDSCatalogs: vi.fn(async () => {}) });
    useCustomFontStore.setState({ loadCustomFonts: vi.fn(async () => {}) });
    useCustomDictionaryStore.setState({ loadCustomDictionaries: vi.fn(async () => true) });
  });

  test("adopts another window's top-level settings from settings.json", async () => {
    renderHook(() => useSettingsSync());
    await receive();

    await waitFor(() => expect(useSettingsStore.getState().settings.libraryColumns).toBe(5));
    const { settings } = useSettingsStore.getState();
    expect(settings.openBookInNewWindow).toBe(false);
    expect(settings.dictionarySettings).toEqual(onDisk.dictionarySettings);
    expect(settings.opdsCatalogs).toEqual(onDisk.opdsCatalogs);
    expect(settings.readwise.accessToken).toBe('token');
    expect(settings.webdav.serverUrl).toBe('https://dav.example.com');
  });

  test("keeps this window's local fields and WebDAV selection, adopts disk connection", async () => {
    renderHook(() => useSettingsSync());
    await receive();
    await waitFor(() => expect(useSettingsStore.getState().settings.libraryColumns).toBe(5));

    const { settings } = useSettingsStore.getState();
    expect(settings.lastOpenBooks).toEqual(['book-in-this-window']);
    expect(settings.alwaysOnTop).toBe(false);
    expect(settings.readwise.lastSyncedAt).toBe(100);
    expect(settings.webdav.enabled).toBe(false);
    expect(settings.webdav.serverUrl).toBe('https://dav.example.com');
  });

  test('adopts a WebDAV provider switch from another window', async () => {
    renderHook(() => useSettingsSync());
    await receive();
    await waitFor(() => expect(useSettingsStore.getState().settings.libraryColumns).toBe(5));

    await receive({
      cloudSyncProviders: { webdav: { enabled: true, providerSelectedAt: 77 } },
    });
    await waitFor(() => expect(useSettingsStore.getState().settings.webdav.enabled).toBe(true));
    expect(useSettingsStore.getState().settings.webdav.providerSelectedAt).toBe(77);
  });

  test('drops this window cached provider when another window switches', async () => {
    const backendSettings = { webdav: onDisk.webdav };
    const before = await createFileSyncProvider('webdav', backendSettings);
    expect(before).not.toBeNull();
    renderHook(() => useSettingsSync());
    await receive();
    await waitFor(() => expect(useSettingsStore.getState().settings.libraryColumns).toBe(5));
    expect(await createFileSyncProvider('webdav', backendSettings)).toBe(before);

    await receive({ cloudSyncProviders: { webdav: { enabled: true } } });
    await waitFor(async () =>
      expect(await createFileSyncProvider('webdav', backendSettings)).not.toBe(before),
    );
  });

  test('reloads stores whose lists changed on disk', async () => {
    loadSettings.mockResolvedValue({
      ...onDisk,
      customFonts: [{ id: 'font' }],
      opdsCatalogs: [{ id: 'catalog' }],
    } as unknown as SystemSettings);
    renderHook(() => useSettingsSync());
    await receive();

    await waitFor(() => expect(useCustomFontStore.getState().loadCustomFonts).toHaveBeenCalled());
    expect(useCustomOPDSStore.getState().loadCustomOPDSCatalogs).toHaveBeenCalled();
    expect(useCustomDictionaryStore.getState().loadCustomDictionaries).toHaveBeenCalled();
  });

  test('ignores a broadcast before this window has loaded its settings', async () => {
    useSettingsStore.setState({ settings: {} as SystemSettings });
    renderHook(() => useSettingsSync());
    await receive();

    expect(useSettingsStore.getState().settings).toEqual({});
  });
});
