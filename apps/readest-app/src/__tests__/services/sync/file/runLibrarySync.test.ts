// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { readFlowState } from '@/services/sync/dataFlow/log';
import { DEFAULT_SYSTEM_SETTINGS, DEFAULT_WEBDAV_SETTINGS } from '@/services/constants';
import type { Book } from '@/types/book';
import type { CustomFont } from '@/styles/fonts';
import type { SystemSettings } from '@/types/settings';

const engineMethods = vi.hoisted(() => ({
  syncLibrary: vi.fn(),
  pushBookFile: vi.fn(),
  pushBookCover: vi.fn(),
  downloadBookFile: vi.fn(),
}));
vi.mock('@/services/sync/file/engine', () => ({
  FileSyncEngine: vi.fn(function (this: Record<string, unknown>) {
    Object.assign(this, engineMethods);
  }),
}));
vi.mock('@/services/sync/file/appLocalStore', () => ({
  createAppLocalStore: vi.fn(() => ({}) as never),
}));
const createProvider = vi.hoisted(() => vi.fn());
vi.mock('@/services/sync/file/providerRegistry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/sync/file/providerRegistry')>()),
  createFileSyncProvider: createProvider,
}));
const fontMethods = vi.hoisted(() => ({
  syncFonts: vi.fn(),
  downloadFont: vi.fn(),
}));
vi.mock('@/services/sync/file/fonts', () => fontMethods);
const activateFont = vi.hoisted(() => vi.fn());
vi.mock('@/store/customFontStore', () => ({
  useCustomFontStore: { getState: () => ({ activateFontByContentId: activateFont }) },
}));

import {
  canBackendRun,
  getReadyFileSyncBackends,
  runFileBookDownload,
  runFileBookUpload,
  runFileFontDownload,
  runFileLibrarySyncPass,
} from '@/services/sync/file/runLibrarySync';

const result = (over: Record<string, unknown> = {}) => ({
  booksSynced: 0,
  failures: 0,
  failedBooks: [],
  indexPushFailed: false,
  configsUploaded: 0,
  configsDownloaded: 0,
  filesUploaded: 0,
  ...over,
});

const makeBook = (hash: string): Book => ({
  hash,
  format: 'EPUB',
  title: `Book ${hash}`,
  sourceTitle: `Book ${hash}`,
  author: 'A',
  createdAt: 1,
  updatedAt: 1,
});

const settings = (webdav: Record<string, unknown> = {}): SystemSettings =>
  ({
    ...DEFAULT_SYSTEM_SETTINGS,
    webdav: {
      ...DEFAULT_WEBDAV_SETTINGS,
      enabled: true,
      serverUrl: 'https://dav.example',
      username: 'u',
      password: 'p',
      ...webdav,
    },
  }) as SystemSettings;

const appService = { saveSettings: vi.fn(async () => {}) };
const envConfig = {
  getAppService: vi.fn(async () => appService),
} as never;
const t = (key: string) => key;

beforeEach(() => {
  vi.clearAllMocks();
  useSettingsStore.setState({ settings: settings() });
  useLibraryStore.setState({ library: [makeBook('h1')], libraryLoaded: true });
  useFileSyncStore.setState({
    byKind: {},
    lastErrorByKind: {},
  });
  createProvider.mockResolvedValue({ rootPath: '/', readText: vi.fn(), writeText: vi.fn() });
  engineMethods.syncLibrary.mockResolvedValue(result());
  engineMethods.pushBookFile.mockResolvedValue({ uploaded: true });
  engineMethods.pushBookCover.mockResolvedValue({ uploaded: true });
  engineMethods.downloadBookFile.mockResolvedValue(true);
  fontMethods.syncFonts.mockResolvedValue(undefined);
  fontMethods.downloadFont.mockResolvedValue(true);
  activateFont.mockResolvedValue(undefined);
});

describe('getReadyFileSyncBackends', () => {
  test('returns webdav when enabled and canBackendRun is always true', () => {
    expect(canBackendRun('webdav')).toBe(true);
    expect(getReadyFileSyncBackends(settings())).toEqual(['webdav']);
    expect(getReadyFileSyncBackends(settings({ enabled: false }))).toEqual([]);
    expect(getReadyFileSyncBackends(undefined)).toEqual([]);
  });
});

describe('runFileLibrarySyncPass', () => {
  test('returns null when no backend is enabled or the library is not loaded', async () => {
    useSettingsStore.setState({ settings: settings({ enabled: false }) });
    expect(await runFileLibrarySyncPass(envConfig, t)).toBeNull();

    useSettingsStore.setState({ settings: settings() });
    useLibraryStore.setState({ libraryLoaded: false });
    expect(await runFileLibrarySyncPass(envConfig, t)).toBeNull();
    expect(engineMethods.syncLibrary).not.toHaveBeenCalled();
  });

  test('runs the WebDAV engine with progress/notes switches and records the pass', async () => {
    useSettingsStore.setState({
      settings: settings({
        deviceId: 'dev-1',
        syncProgress: false,
        syncNotes: true,
        syncBooks: true,
        syncFonts: true,
      }),
    });
    engineMethods.syncLibrary.mockResolvedValueOnce(
      result({ configsUploaded: 2, filesUploaded: 1 }),
    );

    const res = await runFileLibrarySyncPass(envConfig, t);
    expect(res?.configsUploaded).toBe(2);
    expect(engineMethods.syncLibrary).toHaveBeenCalledTimes(1);
    const [, options] = engineMethods.syncLibrary.mock.calls[0]!;
    expect(options).toMatchObject({
      strategy: 'silent',
      syncBooks: true,
      syncProgress: false,
      syncNotes: true,
      deviceId: 'dev-1',
    });
    expect(fontMethods.syncFonts).toHaveBeenCalledTimes(1);
    expect(appService.saveSettings).toHaveBeenCalled();
    expect(useSettingsStore.getState().settings.webdav.lastSyncedAt).toEqual(expect.any(Number));
    const flow = readFlowState();
    expect(flow.entries.some((e) => e.connector === 'webdav' && e.kind === 'progress')).toBe(true);
    expect(useFileSyncStore.getState().byKind.webdav?.isSyncing).toBe(false);
  });

  test('skips font sync when syncFonts is false', async () => {
    useSettingsStore.setState({ settings: settings({ syncFonts: false }) });
    await runFileLibrarySyncPass(envConfig, t);
    expect(fontMethods.syncFonts).not.toHaveBeenCalled();
  });

  test('isolates an engine failure and records a flow failure', async () => {
    engineMethods.syncLibrary.mockRejectedValueOnce(new Error('dav unreachable'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(runFileLibrarySyncPass(envConfig, t)).resolves.toBeNull();
    expect(useFileSyncStore.getState().lastErrorByKind.webdav).toContain('dav unreachable');
    expect(
      readFlowState().entries.some(
        (e) => e.connector === 'webdav' && e.error === 'dav unreachable',
      ),
    ).toBe(true);
    warn.mockRestore();
  });
});

describe('explicit book transfer', () => {
  test('uploads the file and best-effort cover', async () => {
    const book = makeBook('h1');
    await expect(runFileBookUpload(envConfig, book)).resolves.toBe(true);
    expect(engineMethods.pushBookFile).toHaveBeenCalledWith(book);
    expect(engineMethods.pushBookCover).toHaveBeenCalledWith(book);
    expect(
      readFlowState().entries.some((e) => e.connector === 'webdav' && e.direction === 'push'),
    ).toBe(true);
  });

  test('returns false when upload fails or no provider exists', async () => {
    engineMethods.pushBookFile.mockRejectedValueOnce(new Error('boom'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(runFileBookUpload(envConfig, makeBook('h1'))).resolves.toBe(false);
    warn.mockRestore();

    createProvider.mockResolvedValueOnce(null);
    await expect(runFileBookUpload(envConfig, makeBook('h1'))).resolves.toBe(false);
  });

  test('downloads and stamps the book row', async () => {
    const switches = { syncProgress: false, syncNotes: true };
    useSettingsStore.setState({ settings: settings(switches) });
    const book = makeBook('h1');
    await expect(runFileBookDownload(envConfig, book)).resolves.toBe(true);
    expect(engineMethods.downloadBookFile).toHaveBeenCalledWith(book, undefined, switches);
    expect(book.downloadedAt).toEqual(expect.any(Number));
    expect(book.coverDownloadedAt).toEqual(expect.any(Number));
  });

  test('returns false when the engine has no remote copy', async () => {
    engineMethods.downloadBookFile.mockResolvedValueOnce(false);
    await expect(runFileBookDownload(envConfig, makeBook('h1'))).resolves.toBe(false);
  });
});

describe('runFileFontDownload', () => {
  const font = { contentId: 'cid', name: 'Font' } as CustomFont;

  test('downloads and activates the font from WebDAV', async () => {
    await expect(runFileFontDownload(envConfig, font)).resolves.toBe(true);
    expect(fontMethods.downloadFont).toHaveBeenCalled();
    expect(activateFont).toHaveBeenCalledWith(envConfig, 'cid');
  });

  test('respects syncFonts off unless explicitly overridden', async () => {
    useSettingsStore.setState({ settings: settings({ syncFonts: false }) });
    await expect(runFileFontDownload(envConfig, font)).resolves.toBe(false);
    fontMethods.downloadFont.mockClear();
    await expect(runFileFontDownload(envConfig, font, true)).resolves.toBe(true);
    expect(fontMethods.downloadFont).toHaveBeenCalledTimes(1);
  });
});
