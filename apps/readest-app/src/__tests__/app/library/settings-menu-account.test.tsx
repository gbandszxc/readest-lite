// @vitest-environment happy-dom
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SettingsMenu from '@/app/library/components/SettingsMenu';
import { useSettingsStore } from '@/store/settingsStore';

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: null }),
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string) => key,
}));

vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (n: number) => n,
}));

vi.mock('@/hooks/useTransferQueue', () => ({
  useTransferQueue: () => ({
    stats: { active: 0, pending: 0, failed: 0, completed: 0 },
    hasActiveTransfers: false,
    setIsTransferQueueOpen: vi.fn(),
  }),
}));

vi.mock('@/store/themeStore', () => {
  const state = {
    themeMode: 'auto',
    isDarkMode: false,
    safeAreaInsets: null,
    navigationBarInsets: null,
    setThemeMode: vi.fn(),
  };
  return {
    useThemeStore: (selector?: (s: typeof state) => unknown) =>
      selector ? selector(state) : state,
  };
});

vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: () => ({ setLibrary: vi.fn() }),
}));

vi.mock('@/components/Menu', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/services/biometric', () => ({
  getBiometricStatus: vi.fn(async () => ({ available: false, biometryType: '' })),
  getBiometryLabelKey: () => '',
  isBiometricSupported: () => false,
}));

vi.mock('@/utils/window', () => ({
  canToggleFullScreen: () => false,
  tauriHandleSetAlwaysOnTop: vi.fn(),
  toggleFullScreen: vi.fn(),
}));

vi.mock('@/utils/bridge', () => ({
  selectDirectory: vi.fn(async () => ({ path: '' })),
}));

vi.mock('@/utils/permission', () => ({
  requestStoragePermission: vi.fn(async () => false),
}));

vi.mock('@/helpers/settings', () => ({
  saveSysSettings: vi.fn(),
}));

vi.mock('@/components/AboutWindow', () => ({
  setAboutDialogVisible: vi.fn(),
}));

vi.mock('@/components/stats/ReadingStatsDialog', () => ({
  setReadingStatsDialogVisible: vi.fn(),
}));

vi.mock('@/components/vocabulary/VocabularyDialog', () => ({
  setVocabularyDialogVisible: vi.fn(),
}));

vi.mock('@/app/library/components/BackupWindow', () => ({
  setBackupDialogVisible: vi.fn(),
}));

vi.mock('@/app/library/components/CacheManagerWindow', () => ({
  setCacheManagerDialogVisible: vi.fn(),
}));

vi.mock('@/app/library/components/MigrateDataWindow', () => ({
  setMigrateDataDirDialogVisible: vi.fn(),
}));

beforeEach(() => {
  useSettingsStore.setState({
    requestedPanel: null,
    requestedSubPage: null,
    isSettingsDialogOpen: false,
  });
});

afterEach(() => {
  cleanup();
});

describe('SettingsMenu WebDAV settings entry', () => {
  it.each([
    [/WebDAV Sync.*Not connected/, 'webdav'],
    [/Manage Sync/, 'manage-sync'],
  ] as const)('opens the requested page for %s', (name, target) => {
    const setIsDropdownOpen = vi.fn();
    render(<SettingsMenu onPullLibrary={vi.fn()} setIsDropdownOpen={setIsDropdownOpen} />);

    fireEvent.click(screen.getByRole('menuitem', { name }));

    expect(setIsDropdownOpen).toHaveBeenCalledWith(false);
    expect(useSettingsStore.getState().requestedPanel).toBe('Integrations');
    expect(useSettingsStore.getState().requestedSubPage).toBe(target);
    expect(useSettingsStore.getState().isSettingsDialogOpen).toBe(true);
  });
});
