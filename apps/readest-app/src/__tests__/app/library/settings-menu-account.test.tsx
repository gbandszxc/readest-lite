// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SettingsMenu from '@/app/library/components/SettingsMenu';

const mocks = vi.hoisted(() => ({
  setRequestedSubPage: vi.fn(),
  setSettingsDialogOpen: vi.fn(),
  setIsDropdownOpen: vi.fn(),
  state: {
    settings: {
      webdav: {
        enabled: true,
        serverUrl: 'https://dav.example.com',
        username: 'alice',
        password: 'p',
        rootPath: '/',
        lastSyncedAt: 1,
      },
      pinCodeEnabled: false,
      alwaysOnTop: false,
      openLastBooks: false,
      autoImportBooksOnOpen: false,
    },
    setSettingsDialogOpen: vi.fn(),
    setRequestedSubPage: vi.fn(),
  },
}));

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/hooks/useTransferQueue', () => ({
  useTransferQueue: () => ({
    stats: { active: 0, pending: 0, failed: 0 },
    hasActiveTransfers: false,
    setIsTransferQueueOpen: vi.fn(),
  }),
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: { hasWindow: false } }),
}));
vi.mock('@/store/themeStore', () => ({
  useThemeStore: () => ({ themeMode: 'light', setThemeMode: vi.fn() }),
}));
vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: () => ({ setLibrary: vi.fn() }),
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => mocks.state,
}));
vi.mock('@/store/appLockStore', () => ({
  useAppLockStore: () => ({ openDialog: vi.fn() }),
}));
vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: () => false,
  isWebAppPlatform: () => true,
}));
vi.mock('@/services/biometric', () => ({
  getBiometricStatus: vi.fn(),
  getBiometryLabelKey: vi.fn(),
  isBiometricSupported: () => false,
}));
vi.mock('@/utils/window', () => ({
  canToggleFullScreen: () => false,
  tauriHandleSetAlwaysOnTop: vi.fn(),
  toggleFullScreen: vi.fn(),
}));
vi.mock('@/utils/permission', () => ({ requestStoragePermission: vi.fn() }));
vi.mock('@/utils/bridge', () => ({ selectDirectory: vi.fn() }));
vi.mock('@/utils/ambientLight', () => ({ nextThemeMode: () => 'dark' }));
vi.mock('@/helpers/settings', () => ({ saveSysSettings: vi.fn() }));
vi.mock('@/components/stats/ReadingStatsDialog', () => ({
  setReadingStatsDialogVisible: vi.fn(),
}));
vi.mock('@/components/vocabulary/VocabularyDialog', () => ({
  setVocabularyDialogVisible: vi.fn(),
}));
vi.mock('@/app/library/components/BackupWindow', () => ({ setBackupDialogVisible: vi.fn() }));
vi.mock('@/app/library/components/CacheManagerWindow', () => ({
  setCacheManagerDialogVisible: vi.fn(),
}));
vi.mock('@/app/library/components/MigrateDataWindow', () => ({
  setMigrateDataDirDialogVisible: vi.fn(),
}));
vi.mock('@/components/AboutWindow', () => ({ setAboutDialogVisible: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('shows WebDAV sync and settings entries with no account menu', () => {
  render(<SettingsMenu onPullLibrary={vi.fn()} setIsDropdownOpen={mocks.setIsDropdownOpen} />);

  expect(screen.getByText('WebDAV Sync')).toBeTruthy();
  expect(screen.getByText('WebDAV Settings')).toBeTruthy();
  expect(screen.getByText('File Transfers')).toBeTruthy();
  for (const label of [
    'Sign In',
    'Sign Out',
    'Account',
    'Sync Settings',
    'Logged in',
    'Upgrade to Readest Premium',
    'Cloud File Transfers',
  ]) {
    expect(screen.queryByText(label)).toBeNull();
  }
});

it('opens the WebDAV settings sub-page', () => {
  mocks.state.setRequestedSubPage = mocks.setRequestedSubPage;
  mocks.state.setSettingsDialogOpen = mocks.setSettingsDialogOpen;
  render(<SettingsMenu onPullLibrary={vi.fn()} setIsDropdownOpen={mocks.setIsDropdownOpen} />);

  fireEvent.click(screen.getByText('WebDAV Settings'));
  expect(mocks.setRequestedSubPage).toHaveBeenCalledWith('webdav');
  expect(mocks.setSettingsDialogOpen).toHaveBeenCalledWith(true);
  expect(mocks.setIsDropdownOpen).toHaveBeenCalledWith(false);
});

it('pulls the library from the WebDAV Sync row', () => {
  const pull = vi.fn();
  render(<SettingsMenu onPullLibrary={pull} setIsDropdownOpen={mocks.setIsDropdownOpen} />);

  fireEvent.click(screen.getByText('WebDAV Sync'));
  expect(pull).toHaveBeenCalledWith(true, true);
});
