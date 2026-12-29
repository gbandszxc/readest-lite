// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor as waitForWithOptions } from '@testing-library/react';
import type { Book, BookConfig, BookNote } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import { FileSyncEngine } from '@/services/sync/file/engine';
import { buildRemotePayload, type RemoteBookConfig } from '@/services/sync/file/wire';
import { eventDispatcher } from '@/utils/event';

const waitFor = <T>(callback: () => T | Promise<T>) =>
  waitForWithOptions(callback, { interval: 1 });

const pushBookConfig = vi.fn(
  async (_book: Book, _config: BookConfig, _deviceId: string, _options?: unknown) => undefined,
);
const readBookConfig = vi.fn(async (_book: Book): Promise<RemoteBookConfig | null> => null);
const pushBookFile = vi.fn(async (_book: Book) => ({ uploaded: true }));
const pushBookCover = vi.fn(async (_book: Book) => ({ uploaded: true }));

vi.mock('@/services/sync/file/engine', () => ({
  FileSyncEngine: vi.fn(function (this: Record<string, unknown>) {
    this['pushBookConfig'] = pushBookConfig;
    this['readBookConfig'] = readBookConfig;
    this['pushBookFile'] = pushBookFile;
    this['pushBookCover'] = pushBookCover;
  }),
}));

vi.mock('@/services/sync/file/providerRegistry', () => ({
  createFileSyncProvider: vi.fn(async () => ({}) as never),
}));

vi.mock('@/services/sync/file/appLocalStore', () => ({
  createAppLocalStore: vi.fn(() => ({}) as never),
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string) => s,
}));
vi.mock('@/app/reader/utils/feedUpdate', () => ({
  awaitsFeedUpdate: vi.fn(async () => false),
  showFeedUpdate: vi.fn(),
  lacksArticle: vi.fn(() => false),
}));

const envMocks = vi.hoisted(() => ({ envConfig: {}, appService: {} }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => envMocks,
}));

const focus = vi.hoisted(() => ({ change: (_active: boolean) => {} }));
vi.mock('@/app/reader/hooks/useWindowActiveChanged', () => ({
  useWindowActiveChanged: (callback: (active: boolean) => void) => {
    focus.change = callback;
  },
}));

const settingsState = vi.hoisted(() => ({
  settings: {
    webdav: {
      enabled: true,
      serverUrl: 'https://dav.example',
      username: 'u',
      password: 'p',
    },
  } as unknown as SystemSettings,
}));
const setSettingsMock = vi.fn((next: SystemSettings) => {
  settingsState.settings = next;
});
const saveSettingsMock = vi.fn(async () => {});

vi.mock('@/store/settingsStore', () => {
  const useSettingsStore = () => ({
    settings: settingsState.settings,
    setSettings: setSettingsMock,
    saveSettings: saveSettingsMock,
  });
  useSettingsStore.getState = () => ({
    settings: settingsState.settings,
    setSettings: setSettingsMock,
    saveSettings: saveSettingsMock,
  });
  return { useSettingsStore };
});

const makeBook = (): Book => ({
  hash: 'h1',
  format: 'EPUB',
  title: 'Book 1',
  sourceTitle: 'Book 1',
  author: 'A',
  createdAt: 1,
  updatedAt: 1,
});

const remoteConfig = (config: Partial<BookConfig>) =>
  buildRemotePayload(makeBook(), config as BookConfig, 'remote');

const bookDataState = vi.hoisted(() => ({
  config: { updatedAt: 1, location: 'local-loc', booknotes: [] } as BookConfig,
}));
const getConfigMock = vi.fn((_key: string) => bookDataState.config);
const setConfigMock = vi.fn((_key: string, partial: Partial<BookConfig>) => {
  bookDataState.config = { ...bookDataState.config, ...partial };
});
const saveConfigMock = vi.fn(async () => {});
const getBookDataMock = vi.fn(() => ({ book: makeBook() }));

vi.mock('@/store/bookDataStore', () => {
  const state = {
    getConfig: getConfigMock,
    setConfig: setConfigMock,
    saveConfig: saveConfigMock,
    getBookData: getBookDataMock,
  };
  const useBookDataStore = <R>(selector?: (s: typeof state) => R) =>
    selector ? selector(state) : (state as unknown as R);
  useBookDataStore.getState = () => state;
  return { useBookDataStore };
});

const readerState = vi.hoisted(() => ({
  viewSettings: null as Record<string, unknown> | null,
}));
const setViewSettingsMock = vi.fn();
vi.mock('@/store/readerStore', () => {
  const state = {
    getView: () => null,
    getViewsById: () => [],
    getViewState: () => ({ previewMode: false }),
    getViewSettings: () => readerState.viewSettings,
    setViewSettings: setViewSettingsMock,
  };
  const useReaderStore = <R>(selector?: (s: typeof state) => R) =>
    selector ? selector(state) : (state as unknown as R);
  useReaderStore.getState = () => state;
  return { useReaderStore };
});

const progressState = vi.hoisted(() => ({ location: 'local-loc' }));
vi.mock('@/store/readerProgressStore', () => ({
  useBookProgress: () => ({ location: progressState.location }),
  getBookProgress: () => ({ location: progressState.location }),
}));

const { useFileSync, remoteProgressApplied } = await import('@/app/reader/hooks/useFileSync');

const noteA: BookNote = {
  id: 'a',
  type: 'annotation',
  cfi: 'epubcfi(/6/4!/4/2/2:0)',
  note: '',
  createdAt: 1,
  updatedAt: 1,
};
const noteB: BookNote = {
  id: 'b',
  type: 'annotation',
  cfi: 'epubcfi(/6/8!/4/2/2:0)',
  note: '',
  createdAt: 2,
  updatedAt: 2,
};

const webdavSettings = (over: Record<string, unknown> = {}) =>
  ({
    webdav: {
      enabled: true,
      serverUrl: 'https://dav.example',
      username: 'u',
      password: 'p',
      ...over,
    },
  }) as unknown as SystemSettings;

beforeEach(() => {
  vi.clearAllMocks();
  settingsState.settings = webdavSettings();
  bookDataState.config = { updatedAt: 1, location: 'local-loc', booknotes: [] };
  progressState.location = 'local-loc';
  readerState.viewSettings = null;
  pushBookConfig.mockResolvedValue(undefined);
  readBookConfig.mockResolvedValue(null);
  pushBookFile.mockResolvedValue({ uploaded: true });
  pushBookCover.mockResolvedValue({ uploaded: true });
});

afterEach(() => {
  cleanup();
});

describe('remoteProgressApplied', () => {
  test('reports only a real location change', () => {
    expect(remoteProgressApplied('a', 'b')).toBe(true);
    expect(remoteProgressApplied('a', 'a')).toBe(false);
    expect(remoteProgressApplied('a', undefined)).toBe(false);
    expect(remoteProgressApplied(undefined, 'b')).toBe(true);
  });
});

describe('useFileSync WebDAV', () => {
  test('pulls a remote config on open and merges progress + notes', async () => {
    readBookConfig.mockResolvedValueOnce(
      remoteConfig({ updatedAt: 2, location: 'remote-loc', booknotes: [noteA] }),
    );
    renderHook(() => useFileSync('h1-view1'));
    await waitFor(() =>
      expect(setConfigMock).toHaveBeenCalledWith(
        'h1-view1',
        expect.objectContaining({ location: 'remote-loc', booknotes: [noteA] }),
      ),
    );
    expect(readBookConfig).toHaveBeenCalledTimes(1);
  });

  test('pushes config with the webdav field switches from settings', async () => {
    settingsState.settings = webdavSettings({ syncProgress: false, syncNotes: true });
    const { result } = renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(pushBookConfig).toHaveBeenCalled());

    expect(pushBookConfig.mock.lastCall![3]).toEqual({
      syncProgress: false,
      syncNotes: true,
    });
    expect(pushBookConfig.mock.lastCall![2]).toEqual(expect.any(String));
    expect(setSettingsMock).toHaveBeenCalled();
    await act(async () => result.current.pushNow());
  });

  test('does not pull or push config when both switches are off', async () => {
    settingsState.settings = webdavSettings({ syncProgress: false, syncNotes: false });
    const { result } = renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(pushBookCover).toHaveBeenCalled());
    await act(async () => {
      await result.current.pullNow();
      await result.current.pushNow();
    });
    expect(readBookConfig).not.toHaveBeenCalled();
    expect(pushBookConfig).not.toHaveBeenCalled();
  });

  test('syncProgress=false keeps the local position while notes still merge', async () => {
    settingsState.settings = webdavSettings({ syncProgress: false, syncNotes: true });
    readBookConfig.mockResolvedValueOnce(
      remoteConfig({ updatedAt: 9, location: 'remote-loc', booknotes: [noteA] }),
    );
    renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(saveConfigMock).toHaveBeenCalled());
    expect(bookDataState.config.location).toBe('local-loc');
    expect(bookDataState.config.booknotes).toEqual([noteA]);
  });

  test('syncNotes=false keeps local notes while progress still merges', async () => {
    settingsState.settings = webdavSettings({ syncProgress: true, syncNotes: false });
    bookDataState.config = { ...bookDataState.config, booknotes: [noteA] };
    readBookConfig.mockResolvedValueOnce(
      remoteConfig({ updatedAt: 9, location: 'remote-loc', booknotes: [noteB] }),
    );
    renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(saveConfigMock).toHaveBeenCalled());
    expect(bookDataState.config.location).toBe('remote-loc');
    expect(bookDataState.config.booknotes).toEqual([noteA]);
  });

  test('ignores a remote config when strategy is send', async () => {
    settingsState.settings = webdavSettings({ strategy: 'send' });
    readBookConfig.mockResolvedValue(
      remoteConfig({ updatedAt: 9, location: 'remote-loc', booknotes: [noteA] }),
    );
    renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(pushBookConfig).toHaveBeenCalled());
    expect(readBookConfig).not.toHaveBeenCalled();
  });

  test('uploads book file only when syncBooks is on', async () => {
    settingsState.settings = webdavSettings({ syncBooks: true });
    renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(pushBookFile).toHaveBeenCalledTimes(1));

    cleanup();
    vi.clearAllMocks();
    settingsState.settings = webdavSettings({ syncBooks: false });
    renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(pushBookCover).toHaveBeenCalled());
    expect(pushBookFile).not.toHaveBeenCalled();
  });

  test('releases the upload lock after a failed book-file upload', async () => {
    settingsState.settings = webdavSettings({ syncBooks: true });
    readBookConfig.mockRejectedValue(new Error('remote unreachable'));
    pushBookFile.mockRejectedValueOnce(new Error('network blip'));
    const { rerender } = renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(pushBookFile).toHaveBeenCalledTimes(1));

    await eventDispatcher.dispatch('pull-file-sync', { bookKey: 'h1-view1' });
    progressState.location = 'local-loc-2';
    rerender();
    await waitFor(() => expect(pushBookFile).toHaveBeenCalledTimes(2));
  });

  test('applies pulled book CSS to the live view settings', async () => {
    readerState.viewSettings = {};
    readBookConfig.mockResolvedValueOnce(
      remoteConfig({
        updatedAt: 2,
        location: 'remote-loc',
        viewSettings: {
          userStylesheet: 'p { color: red; }',
          userStylesheetsUpdatedAt: 5,
        },
      }),
    );
    renderHook(() => useFileSync('h1-view1'));
    await waitFor(() =>
      expect(setViewSettingsMock).toHaveBeenCalledWith(
        'h1-view1',
        expect.objectContaining({
          userStylesheet: 'p { color: red; }',
          userStylesheetsUpdatedAt: 5,
        }),
      ),
    );
  });

  test('no backend is built when WebDAV is disabled', async () => {
    settingsState.settings = webdavSettings({ enabled: false });
    renderHook(() => useFileSync('h1-view1'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(FileSyncEngine).not.toHaveBeenCalled();
    expect(readBookConfig).not.toHaveBeenCalled();
  });
});

test('refuses to replace an unreadable remote position with a stale local page', async () => {
  readBookConfig.mockRejectedValue(new Error('offline'));
  renderHook(() => useFileSync('h1-view1'));
  await waitFor(() => expect(pushBookCover).toHaveBeenCalled());
  expect(pushBookConfig).not.toHaveBeenCalled();
});

test('a short trip to another device refreshes immediately and keeps the displaced place', async () => {
  const position = (chapter: string, at: number): BookConfig => ({
    location: chapter,
    updatedAt: at,
    positionTime: { location: chapter, at },
  });
  bookDataState.config = position('chapter-600', 1);
  readBookConfig.mockResolvedValue(remoteConfig(bookDataState.config));
  renderHook(() => useFileSync('h1-view1'));
  await waitFor(() => expect(saveConfigMock).toHaveBeenCalled());
  act(() => focus.change(false));
  readBookConfig.mockResolvedValue(remoteConfig(position('chapter-628', 2)));
  act(() => focus.change(true));
  await waitFor(() => expect(bookDataState.config.location).toBe('chapter-628'));
  expect(bookDataState.config.positionHistory?.[0]?.location).toBe('chapter-600');
});
