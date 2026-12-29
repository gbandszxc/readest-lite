// @vitest-environment happy-dom
import { bookDataStoreHooks } from '@/__tests__/helpers/book-data-store-mock';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const dispatch = vi.fn();
  const setRequestedPanel = vi.fn();
  const setRequestedSubPage = vi.fn();
  const setSettingsDialogOpen = vi.fn();
  const setSettingsDialogBookKey = vi.fn();
  return {
    dispatch,
    setRequestedPanel,
    setRequestedSubPage,
    setSettingsDialogOpen,
    setSettingsDialogBookKey,
    state: {
      settings: {
        webdav: {
          enabled: true,
          serverUrl: 'https://dav.example.com',
          username: 'alice',
          password: 'secret',
          rootPath: '/',
        },
      },
      setRequestedPanel,
      setSettingsDialogOpen,
      setSettingsDialogBookKey,
      setRequestedSubPage,
    },
  };
});
const mockDispatch = h.dispatch;
const mockSetRequestedPanel = h.setRequestedPanel;
const mockSetRequestedSubPage = h.setRequestedSubPage;
const mockSetSettingsDialogOpen = h.setSettingsDialogOpen;
const mockSetSettingsDialogBookKey = h.setSettingsDialogBookKey;
const store = { state: h.state };

const mockBookData = {
  isFixedLayout: false,
  bookDoc: {
    dir: undefined as string | undefined,
    rendition: { layout: 'reflowable' },
    sections: [{ pageSpread: '' }],
  },
};

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: { hasAmbientLightSensor: false } }),
}));
vi.mock('@/store/themeStore', () => ({
  useThemeStore: () => ({ themeMode: 'auto', isDarkMode: false, setThemeMode: vi.fn() }),
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({
    getView: () => ({ book: {}, renderer: { setAttribute: vi.fn() } }),
    getViewSettings: () => ({
      scrolled: false,
      scrolledDirection: 'vertical',
      webtoonMode: false,
      paragraphMode: { enabled: false },
      zoomLevel: 100,
      contrast: 100,
      zoomMode: 'fit-page',
      spreadMode: 'auto',
      keepCoverSpread: true,
      invertImgColorInDark: false,
      applyThemeToPDF: false,
      vertical: false,
      writingMode: 'auto',
    }),
    getViewState: () => ({}),
    setViewSettings: vi.fn(),
    recreateViewer: vi.fn(),
  }),
}));
vi.mock('@/store/bookDataStore', () => ({
  ...bookDataStoreHooks(() => ({ getConfig: () => ({}), getBookData: () => mockBookData })),
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => store.state,
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string) => key,
}));
vi.mock('@/hooks/useResponsiveSize', () => ({ useResponsiveSize: (n: number) => n }));
vi.mock('@/helpers/settings', () => ({ saveViewSettings: vi.fn() }));
vi.mock('@/components/vocabulary/VocabularyDialog', () => ({
  setVocabularyDialogVisible: vi.fn(),
}));
vi.mock('@/services/constants', () => ({
  MAX_ZOOM_LEVEL: 200,
  MIN_ZOOM_LEVEL: 50,
  ZOOM_STEP: 10,
  MAX_CONTRAST: 200,
  MIN_CONTRAST: 50,
  CONTRAST_STEP: 10,
}));
vi.mock('@/utils/style', () => ({ getStyles: vi.fn() }));
vi.mock('@/utils/webtoon', () => ({ getScrollGapAttr: vi.fn() }));
vi.mock('@/app/reader/hooks/useCapturedTurn', () => ({ applyPageTurnAttributes: vi.fn() }));
vi.mock('@/utils/config', () => ({ getMaxInlineSize: () => 720 }));
vi.mock('@/utils/ambientLight', () => ({ nextThemeMode: (mode: string) => mode }));
vi.mock('@/utils/window', () => ({ canToggleFullScreen: () => false, toggleFullScreen: vi.fn() }));
vi.mock('@/utils/event', () => ({
  eventDispatcher: {
    dispatch: (...a: unknown[]) => mockDispatch(...a),
    on: vi.fn(),
    off: vi.fn(),
    onSync: vi.fn(),
    offSync: vi.fn(),
  },
}));

import { useFileSyncStore } from '@/store/fileSyncStore';
const ViewMenu = (await import('@/app/reader/components/ViewMenu')).default;

const configuredWebdav = {
  enabled: true,
  serverUrl: 'https://dav.example.com',
  username: 'alice',
  password: 'secret',
  rootPath: '/',
};

describe('ViewMenu WebDAV sync row', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useFileSyncStore.setState({ byKind: {}, activeKind: null, lastErrorByKind: {} });
    store.state.settings.webdav = configuredWebdav;
  });

  afterEach(() => cleanup());

  it('shows WebDAV status and dispatches only file-sync actions on tap', () => {
    render(<ViewMenu bookKey='book-1' />);

    expect(screen.getByText('Connected')).toBeTruthy();
    expect(screen.getByText('WebDAV Sync')).toBeTruthy();
    fireEvent.click(screen.getByText('Connected'));

    const events = mockDispatch.mock.calls.map((call) => call[0]);
    expect(events).toEqual(['push-file-sync', 'pull-file-sync']);
    expect(mockSetRequestedPanel).not.toHaveBeenCalled();
    expect(mockSetRequestedSubPage).not.toHaveBeenCalled();
  });

  it('shows Syncing… while the file sync runs', () => {
    useFileSyncStore.setState({
      byKind: { webdav: { isSyncing: true } },
      activeKind: 'webdav',
      lastErrorByKind: {},
    } as never);
    render(<ViewMenu bookKey='book-1' />);
    expect(screen.getByText('Syncing…')).toBeTruthy();
  });

  it('opens connection settings instead of syncing a disconnected account', () => {
    store.state.settings.webdav = { ...configuredWebdav, enabled: false };
    render(<ViewMenu bookKey='book-1' />);
    fireEvent.click(screen.getByText('Disconnected'));
    expect(mockSetRequestedSubPage).toHaveBeenCalledWith('webdav');
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it('opens WebDAV settings when no server is configured', () => {
    store.state.settings.webdav = {
      enabled: false,
      serverUrl: '',
      username: '',
      password: '',
      rootPath: '/',
    };
    render(<ViewMenu bookKey='book-1' />);

    expect(screen.getByText('Not connected')).toBeTruthy();
    expect(screen.getByText('WebDAV Sync')).toBeTruthy();
    fireEvent.click(screen.getByText('Not connected'));

    expect(mockSetRequestedPanel).toHaveBeenCalledWith('Integrations');
    expect(mockSetRequestedSubPage).toHaveBeenCalledWith('webdav');
    expect(mockSetSettingsDialogBookKey).toHaveBeenCalledWith('book-1');
    expect(mockSetSettingsDialogOpen).toHaveBeenCalledWith(true);
    expect(mockDispatch).not.toHaveBeenCalled();
  });
});
