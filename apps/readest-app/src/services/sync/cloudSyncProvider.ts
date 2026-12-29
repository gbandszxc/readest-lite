import type { SystemSettings } from '@/types/settings';
import type { FileSyncBackendKind } from '@/services/sync/file/providerRegistry';

/**
 * Sync is WebDAV-only. Kept as a named kind for UI/stores that label providers.
 */
export type CloudSyncProviderKind = 'webdav';

/** Settings slice key for a file-sync backend kind. */
export const settingsKeyForBackend = (_kind: FileSyncBackendKind): 'webdav' => 'webdav';

/** Providers whose saved connection the Integrations page can Forget (#7799). */
export type ForgettableConnection = 'webdav';

/**
 * Reset a provider's server address and login to the defaults. Per-device
 * state (`enabled`, `deviceId`, sync toggles, cursors) is kept: Forget only
 * removes what the user typed into the connect form.
 */
export const withConnectionForgotten = (
  settings: SystemSettings,
  _kind: ForgettableConnection,
): SystemSettings => ({
  ...settings,
  webdav: {
    ...settings.webdav,
    serverUrl: '',
    username: '',
    password: '',
    rootPath: '/',
    syncFolder: undefined,
  },
});

/** Human-readable provider name (product name — deliberately untranslated). */
export const cloudProviderDisplayName = (_kind: CloudSyncProviderKind): string => 'WebDAV';

/**
 * The file-sync backends the user has switched on. With only WebDAV left this
 * is either `['webdav']` or empty.
 */
export const getEnabledFileSyncBackends = (
  settings: SystemSettings | null | undefined,
): FileSyncBackendKind[] => (settings?.webdav?.enabled ? ['webdav'] : []);

/** The backends that may run right now. */
export const getActiveFileSyncBackends = (
  settings: SystemSettings | null | undefined,
): FileSyncBackendKind[] => getEnabledFileSyncBackends(settings);

/**
 * One-time upgrade migration helper (appService migrate20260706): users who
 * already had WebDAV enabled before provider selection shipped get syncBooks
 * flipped on once so their books keep backing up somewhere. Mutates `settings`
 * in place and returns whether anything changed.
 */
export const applySyncBooksAutoEnable = (settings: SystemSettings): boolean => {
  if (settings.webdav?.enabled && !settings.webdav.syncBooks) {
    settings.webdav = { ...settings.webdav, syncBooks: true };
    return true;
  }
  return false;
};
