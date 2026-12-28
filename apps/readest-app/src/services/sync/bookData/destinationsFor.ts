import { useSettingsStore } from '@/store/settingsStore';
import { getActiveFileSyncBackends } from '@/services/sync/cloudSyncProvider';
import { createFileSyncProvider } from '@/services/sync/file/providerRegistry';
import type { AppService } from '@/types/system';
import { createFileSyncDestination } from './fileSyncDestination';
import type { BookDataDestination } from './types';

/**
 * Where a book's data (downloaded read-aloud packs, etc.) syncs right now:
 * every enabled WebDAV destination. Book Data is always on with WebDAV — the
 * old sync-category / Readest Cloud switches were removed.
 */
export const getBookDataDestinations = async (
  _appService: AppService,
  _bookHash: string,
  _forFeed = false,
): Promise<BookDataDestination[]> => {
  const settings = useSettingsStore.getState().settings;
  const destinations: BookDataDestination[] = [];
  for (const backend of getActiveFileSyncBackends(settings)) {
    const provider = await createFileSyncProvider(backend, settings).catch(() => null);
    if (provider) destinations.push(createFileSyncDestination(backend, provider));
  }
  return destinations;
};

/** Whether a book's data has anywhere to sync right now. */
export const hasBookDataDestination = (_bookHash: string): boolean =>
  getActiveFileSyncBackends(useSettingsStore.getState().settings).length > 0;
