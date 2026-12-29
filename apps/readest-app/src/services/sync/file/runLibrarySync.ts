import { v4 as uuidv4 } from 'uuid';
import { formatSyncFailure } from './syncResult';

import type { Book } from '@/types/book';
import { recordFlow } from '@/services/sync/dataFlow/log';
import type { FlowDirection, FlowKind } from '@/services/sync/dataFlow/types';
import type { EnvConfigType } from '@/services/environment';
import type { ProgressHandler } from '@/utils/transfer';
import type { TranslationFunc } from '@/hooks/useTranslation';
import type { SystemSettings } from '@/types/settings';
import type { CustomFont } from '@/styles/fonts';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { useCustomFontStore } from '@/store/customFontStore';
import { getActiveFileSyncBackends } from '@/services/sync/cloudSyncProvider';
import {
  createFileSyncProvider,
  type FileSyncBackendKind,
} from '@/services/sync/file/providerRegistry';
import { createAppLocalStore } from '@/services/sync/file/appLocalStore';
import { FileSyncEngine, type SyncLibraryResult } from '@/services/sync/file/engine';
import { downloadFont, syncFonts } from '@/services/sync/file/fonts';

/** WebDAV is the only transport; it is always runnable when configured. */
export const canBackendRun = (_kind: FileSyncBackendKind): boolean => true;

/** The enabled WebDAV backend, ready to run. */
export const getReadyFileSyncBackends = (
  settings: SystemSettings | null | undefined,
): FileSyncBackendKind[] => getActiveFileSyncBackends(settings).filter((k) => canBackendRun(k));

/** Build the WebDAV engine, or null when it cannot run here. */
const buildEngine = async (
  envConfig: EnvConfigType,
  kind: FileSyncBackendKind,
  parentTransferId?: string,
): Promise<FileSyncEngine | null> => {
  if (!canBackendRun(kind)) return null;
  const settings = useSettingsStore.getState().settings;
  const appService = await envConfig.getAppService();
  const fileProvider = await createFileSyncProvider(kind, settings, parentTransferId);
  if (!fileProvider) return null;
  const store = createAppLocalStore({ appService, settings, envConfig });
  return new FileSyncEngine(fileProvider, store);
};

const bookFile = (connector: FileSyncBackendKind, direction: FlowDirection) =>
  ({ connector, direction, kind: 'books' }) as const;

export const recordLibraryPass = (connector: FileSyncBackendKind, result: SyncLibraryResult) => {
  const add = (direction: FlowDirection, kind: FlowKind, count: number) =>
    recordFlow({ connector, direction, kind, count });
  add('push', 'progress', result.configsUploaded ?? 0);
  add('pull', 'progress', result.configsDownloaded ?? 0);
  add('push', 'books', result.filesUploaded ?? 0);
  // booksAdded are shelf rows: their files download on demand.
  add('pull', 'books', 0);
  for (const { title, hash, reason, phase } of result.failedBooks) {
    const direction = phase === 'download' ? 'pull' : 'push';
    recordFlow({ ...bookFile(connector, direction), bookTitle: title || hash, error: reason });
  }
  if (result.indexPushFailed)
    recordFlow({ ...bookFile(connector, 'push'), error: 'Failed to upload the library index' });
};

/** A pass that stopped partway doesn't say which side broke, so both are flagged. */
export const recordLibraryPassFailure = (connector: FileSyncBackendKind, error: string) => {
  recordFlow({ ...bookFile(connector, 'pull'), error });
  recordFlow({ ...bookFile(connector, 'push'), error });
};

/** WebDAV library sync. Throws; the caller isolates the failure. */
const syncWebDAV = async (
  envConfig: EnvConfigType,
  kind: FileSyncBackendKind,
  _: TranslationFunc,
): Promise<SyncLibraryResult | null> => {
  const appService = await envConfig.getAppService();
  const current = useSettingsStore.getState().settings;
  const engine = await buildEngine(envConfig, kind);
  if (!engine) return null;

  const ps = current.webdav;
  let deviceId = ps?.deviceId;
  if (!deviceId) {
    deviceId = uuidv4();
    const next = { ...current, webdav: { ...current.webdav, deviceId } };
    useSettingsStore.getState().setSettings(next);
    await appService.saveSettings(next);
  }

  const strategy = ps?.strategy === 'prompt' ? 'silent' : (ps?.strategy ?? 'silent');
  const startedAt = Date.now();
  const result = await engine.syncLibrary(useLibraryStore.getState().library, {
    strategy,
    ...(ps?.syncPreset === 'progress' && {
      progressOnly: true,
      lastProgressSync: ps.lastProgressSync,
    }),
    syncBooks: ps?.syncBooks ?? false,
    syncProgress: ps?.syncProgress ?? true,
    syncNotes: ps?.syncNotes ?? true,
    fullSync: false,
    concurrency: 6,
    deviceId,
    onProgress: ({ index, total, action }) => {
      const label = action === 'downloading' ? _('Downloading') : _('Uploading');
      useFileSyncStore
        .getState()
        .updateProgress(
          kind,
          _('{{action}} {{n}} / {{total}}', { action: label, n: index + 1, total }),
        );
    },
  });

  recordLibraryPass(kind, result);
  // Custom fonts ride the same pass (#7793); a font failure is not a library one.
  if (ps?.syncFonts !== false) {
    try {
      const provider = await createFileSyncProvider(kind, useSettingsStore.getState().settings);
      if (provider) await syncFonts(envConfig, provider, strategy);
    } catch (e) {
      console.warn('[webdav] font sync failed', kind, e);
    }
  }
  if (!result.failures && !result.indexPushFailed) {
    const latest = useSettingsStore.getState().settings;
    const next = {
      ...latest,
      webdav: {
        ...latest.webdav,
        lastSyncedAt: Date.now(),
        ...(ps?.syncPreset === 'progress' && { lastProgressSync: startedAt }),
      },
    };
    useSettingsStore.getState().setSettings(next);
    await appService.saveSettings(next);
  }
  return result;
};

/**
 * Run one library-wide WebDAV sync pass — the shared execution owner for
 * surfaces outside the auto-sync hooks (the SettingsMenu sync row, pull to
 * refresh). The mutex is held for the whole pass.
 */
export const runFileLibrarySyncPass = async (
  envConfig: EnvConfigType,
  _: TranslationFunc,
): Promise<SyncLibraryResult | null> => {
  const backends = getActiveFileSyncBackends(useSettingsStore.getState().settings);
  if (backends.length === 0) return null;

  // NEVER sync a library that is not loaded from disk: pushing an empty index
  // would clobber the remote.
  if (!useLibraryStore.getState().libraryLoaded) return null;

  const kind = backends[0]!;
  if (!useFileSyncStore.getState().beginSync(kind, _('Syncing…'))) return null;

  let result: SyncLibraryResult | null = null;
  try {
    result = await syncWebDAV(envConfig, kind, _);
    if (result) {
      useFileSyncStore.getState().setLastError(kind, formatSyncFailure(result, _));
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    useFileSyncStore.getState().setLastError(kind, message);
    recordLibraryPassFailure(kind, message);
    console.warn('[webdav] library file sync failed', kind, e);
  } finally {
    useFileSyncStore.getState().endSync(kind);
  }
  return result;
};

/**
 * Explicit per-book Upload to WebDAV: pushes the binary (HEAD short-circuited;
 * an already-mirrored file counts as success) plus the cover, best-effort.
 */
export const runFileBookUpload = async (envConfig: EnvConfigType, book: Book): Promise<boolean> => {
  const backends = getActiveFileSyncBackends(useSettingsStore.getState().settings);
  let anyUploaded = false;
  for (const kind of backends) {
    try {
      const engine = await buildEngine(envConfig, kind);
      if (!engine) continue;
      const result = await engine.pushBookFile(book);
      if (result.uploaded) recordFlow({ ...bookFile(kind, 'push'), bookTitle: book.title });
      if (!result.uploaded && result.reason !== 'remote-matches') continue;
      anyUploaded = true;
      try {
        await engine.pushBookCover(book);
      } catch (e) {
        console.warn('[webdav] book cover upload failed', kind, book.hash, e);
      }
    } catch (e) {
      console.warn('[webdav] book upload failed', kind, book.hash, e);
      recordFlow({
        ...bookFile(kind, 'push'),
        bookTitle: book.title,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return anyUploaded;
};

/**
 * Explicit per-book Download from WebDAV. Stamps downloadedAt/coverDownloadedAt
 * like the native download path; persisting the book row (updateBook) and
 * toasts are the caller's job.
 */
export const runFileBookDownload = async (
  envConfig: EnvConfigType,
  book: Book,
  onProgress?: ProgressHandler,
  parentTransferId?: string,
): Promise<boolean> => {
  const settings = useSettingsStore.getState().settings;
  const backends = getActiveFileSyncBackends(settings);
  for (const kind of backends) {
    try {
      const engine = await buildEngine(envConfig, kind, parentTransferId);
      if (!engine) continue;
      const downloaded = await engine.downloadBookFile(book, onProgress, {
        syncProgress: settings.webdav?.syncProgress ?? true,
        syncNotes: settings.webdav?.syncNotes ?? true,
      });
      if (!downloaded) continue;
      recordFlow({ ...bookFile(kind, 'pull'), bookTitle: book.title });
      book.downloadedAt = Date.now();
      if (!book.coverDownloadedAt) book.coverDownloadedAt = Date.now();
      return true;
    } catch (e) {
      console.warn('[webdav] book download failed', kind, book.hash, e);
      recordFlow({
        ...bookFile(kind, 'pull'),
        bookTitle: book.title,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return false;
};

/**
 * Download a synced custom font when the user picks it (#7793), from WebDAV
 * when Sync Custom Fonts is on, then mount it. With `syncFontsOff`, the font
 * switch is ignored: the last resort for a font listed before it was turned off.
 */
export const runFileFontDownload = async (
  envConfig: EnvConfigType,
  font: CustomFont,
  syncFontsOff = false,
): Promise<boolean> => {
  const settings = useSettingsStore.getState().settings;
  const appService = await envConfig.getAppService();
  for (const kind of getReadyFileSyncBackends(settings)) {
    if ((settings.webdav?.syncFonts === false) !== syncFontsOff) continue;
    try {
      const provider = await createFileSyncProvider(kind, settings);
      if (!provider || !(await downloadFont(provider, appService, font))) continue;
      await useCustomFontStore.getState().activateFontByContentId(envConfig, font.contentId!);
      return true;
    } catch (e) {
      console.warn('[webdav] font download failed', kind, font.name, e);
    }
  }
  return false;
};
