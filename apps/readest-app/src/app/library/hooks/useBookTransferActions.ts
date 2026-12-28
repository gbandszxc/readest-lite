import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type { Book } from '@/types/book';
import type { EnvConfigType } from '@/services/environment';
import type { AppService } from '@/types/system';
import { createProgressThrottle, toProgressPercent, type ProgressPayload } from '@/utils/transfer';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { eventDispatcher } from '@/utils/event';
import { getActiveFileSyncBackends } from '@/services/sync/cloudSyncProvider';
import { runFileBookDownload, runFileBookUpload } from '@/services/sync/file/runLibrarySync';
import { discardDeletedDownload, getPurgeCount } from '@/services/deletedDownload';

/**
 * One throttle runs per in-flight transfer, and every emit re-renders the
 * visible shelf, so a bulk download multiplies this rate by the batch size.
 * Matches the cadence of the single page-level throttle this replaced.
 */
const PROGRESS_THROTTLE_MS = 500;

interface BookDownloadOptions {
  redownload?: boolean;
  queued?: boolean;
  // Bulk callers (the select-mode Download action, #5244) report one summary
  // toast for the whole batch instead of one per book — a group can hold
  // hundreds.
  silent?: boolean;
}

/**
 * Explicit per-book Upload/Download routing. WebDAV is the only remote file
 * mirror, so both actions route directly there and report one toast.
 */
export const useBookTransferActions = (
  envConfig: EnvConfigType,
  _appService: AppService | null,
  updateBook: (envConfig: EnvConfigType, book: Book) => Promise<void>,
  setBooksTransferProgress: Dispatch<SetStateAction<{ [key: string]: number }>>,
) => {
  const _ = useTranslation();

  const trackProgress = (bookHash: string) => {
    let settled = false;
    const throttle = createProgressThrottle((progress: ProgressPayload) => {
      setBooksTransferProgress((prev) => {
        const next = toProgressPercent(progress);
        if (prev[bookHash] === next) return prev;
        return { ...prev, [bookHash]: next };
      });
    }, PROGRESS_THROTTLE_MS);
    throttle.push({ progress: 0, total: 0, transferSpeed: 0 });
    return {
      onProgress: (progress: ProgressPayload) => {
        if (!settled) throttle.push(progress);
      },
      done: () => {
        settled = true;
        throttle.cancel();
        setBooksTransferProgress((prev) => {
          if (prev[bookHash] == null) return prev;
          const next = { ...prev };
          delete next[bookHash];
          return next;
        });
      },
    };
  };

  const handleBookUpload = useCallback(
    async (book: Book, _syncBooks = true) => {
      const settingsNow = useSettingsStore.getState().settings;
      const backends = getActiveFileSyncBackends(settingsNow);
      if (backends.length === 0) {
        eventDispatcher.dispatch('toast', {
          type: 'info',
          timeout: 5000,
          message: _('Turn on a provider in Cloud Sync settings to upload this book'),
        });
        return false;
      }
      const pushed = await runFileBookUpload(envConfig, book);
      if (pushed) {
        eventDispatcher.dispatch('toast', {
          type: 'info',
          timeout: 2000,
          message: _('Book uploaded: {{title}}', { title: book.title }),
        });
        return true;
      }
      eventDispatcher.dispatch('toast', {
        type: 'error',
        timeout: 5000,
        message: _('Failed to upload book: {{title}}', { title: book.title }),
      });
      return false;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const handleBookDownload = useCallback(
    async (book: Book, downloadOptions: BookDownloadOptions = {}) => {
      const { queued = false, silent = false } = downloadOptions;
      // Downloads stamp the book they are given: a copy keeps those stamps off a
      // delete made on the library entry meanwhile (#9232).
      const before = { ...book };
      const downloaded = { ...book };
      const purgesBefore = getPurgeCount(book.hash);
      const getCurrent = () => useLibraryStore.getState().getBookByHash(book.hash);
      // Only an entry that was there can be deleted meanwhile.
      const listed = !!getCurrent();
      const deletedMeanwhile = async () =>
        listed &&
        discardDeletedDownload(await envConfig.getAppService(), before, getCurrent(), purgesBefore);
      const saveDownload = async () => {
        const { downloadedAt, coverDownloadedAt } = downloaded;
        // The open book details read these off the entry they were given.
        Object.assign(book, { downloadedAt, coverDownloadedAt });
        const current = getCurrent() ?? book;
        const updatedAt = Math.max(current.updatedAt, downloaded.updatedAt);
        await updateBook(envConfig, { ...current, downloadedAt, coverDownloadedAt, updatedAt });
      };

      const settingsNow = useSettingsStore.getState().settings;
      const backends = getActiveFileSyncBackends(settingsNow);
      if (backends.length > 0) {
        const tracker = trackProgress(book.hash);
        let ok = false;
        try {
          ok = await runFileBookDownload(envConfig, downloaded, tracker.onProgress);
        } finally {
          tracker.done();
        }
        if (await deletedMeanwhile()) return false;
        if (ok) {
          await saveDownload();
          if (!silent) {
            eventDispatcher.dispatch('toast', {
              type: 'info',
              timeout: 2000,
              message: _('Book downloaded: {{title}}', { title: book.title }),
            });
          }
          return true;
        }
        if (!silent) {
          eventDispatcher.dispatch('toast', {
            type: 'error',
            timeout: 2000,
            message: _('Failed to download book: {{title}}', { title: book.title }),
          });
        }
        return false;
      }

      void queued;
      if (!silent) {
        eventDispatcher.dispatch('toast', {
          type: 'error',
          timeout: 2000,
          message: _('Failed to download book: {{title}}', { title: book.title }),
        });
      }
      return false;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return { handleBookUpload, handleBookDownload };
};
