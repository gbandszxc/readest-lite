import { useCallback } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { eventDispatcher } from '@/utils/event';
import { useSettingsStore } from '@/store/settingsStore';
import { getActiveFileSyncBackends } from '@/services/sync/cloudSyncProvider';
import { runFileLibrarySyncPass } from '@/services/sync/file/runLibrarySync';

/**
 * Library-level WebDAV sync facade used by the library page, pull-to-refresh
 * and the Settings menu. Readest Cloud sync is gone; WebDAV is the only remote
 * channel, and `useLibraryFileSync` covers background/initial auto-sync.
 *
 * `pullLibrary` runs a pass immediately (manual refresh / Sync now) and, when
 * `verbose` is set, reports one combined toast. `pushLibrary` schedules a pass
 * after local library mutations (import / delete); the runner holds its own
 * mutex so overlapping calls coalesce instead of racing.
 */
export const useBooksSync = () => {
  const _ = useTranslation();
  const { envConfig } = useEnv();

  const pullLibrary = useCallback(
    async (fullRefresh = false, verbose = false) => {
      void fullRefresh;
      const settings = useSettingsStore.getState().settings;
      if (getActiveFileSyncBackends(settings).length === 0) return;
      const result = await runFileLibrarySyncPass(envConfig, _);
      if (!verbose) return;
      const succeeded = result !== null && !result.indexPushFailed && !result.failures;
      eventDispatcher.dispatch('toast', {
        type: succeeded ? 'info' : 'error',
        message: succeeded
          ? _('{{count}} book(s) synced', { count: result?.booksSynced ?? 0 })
          : _('Sync failed'),
      });
    },
    [_, envConfig],
  );

  const pushLibrary = useCallback(async () => {
    const settings = useSettingsStore.getState().settings;
    if (getActiveFileSyncBackends(settings).length === 0) return;
    await runFileLibrarySyncPass(envConfig, _);
  }, [_, envConfig]);

  return { pullLibrary, pushLibrary };
};
