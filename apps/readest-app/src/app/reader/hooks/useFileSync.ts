import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { useEnv } from '@/context/EnvContext';
import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import { getBookProgress, useBookProgress } from '@/store/readerProgressStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { debounce } from '@/utils/debounce';
import { eventDispatcher } from '@/utils/event';
import { pickNewerTTSRoles } from '@/utils/ttsRoles';
import { pickNewerUserStylesheets } from '@/utils/userStylesheets';
import { isFirstOpenPage } from '@/utils/positionTime';
import type { BookNote } from '@/types/book';
import { recordFlow } from '@/services/sync/dataFlow/log';
import { isFeedBook } from '@/services/rss/feedBookUrl';
import { lacksArticle } from '@/services/rss/feedReader';
import { awaitsFeedUpdate, showFeedUpdate } from '../utils/feedUpdate';
import { FileSyncEngine } from '@/services/sync/file/engine';
import { configChanged, mergeBookConfig } from '@/services/sync/file/merge';
import type { RemoteBookConfig } from '@/services/sync/file/wire';
import { FileSyncError } from '@/services/sync/file/provider';
import { createAppLocalStore } from '@/services/sync/file/appLocalStore';
import { createFileSyncProvider } from '@/services/sync/file/providerRegistry';
import { getActiveFileSyncBackends } from '@/services/sync/cloudSyncProvider';
import { removeBookNoteOverlays } from '../utils/annotatorUtil';
import { useWindowActiveChanged } from './useWindowActiveChanged';

/**
 * Per-book WebDAV sync hook — the single remote channel for reading progress
 * and annotations. Progress and notes live in one shared config.json; the
 * `webdav.syncProgress` / `webdav.syncNotes` switches gate both push and pull
 * field-by-field so turning a switch off never overwrites that field remotely
 * and never lets the remote overwrite it locally.
 *
 * Energy budget:
 *   - Push debounce: 5 s.
 *   - Pull cooldown: 60 s.
 *   - Open-pull skip: 30 s.
 *
 * Strategy semantics:
 *   - 'silent' (default): always push and always pull, latest writer wins
 *   - 'send':   push only, never pull
 *   - 'receive': pull only, never push
 *   - 'prompt': not implemented — falls back to 'silent'
 */

const PUSH_DEBOUNCE_MS = 5_000;
const PULL_COOLDOWN_MS = 60_000;
const OPEN_PULL_SKIP_MS = 30_000;

/**
 * Whether a pull actually landed a remote reading position: the merged
 * location exists and differs from what this device already had. Drives the
 * "Reading Progress Synced" hint.
 */
export const remoteProgressApplied = (
  localLocation: string | null | undefined,
  mergedLocation: string | null | undefined,
): boolean => !!mergedLocation && mergedLocation !== localLocation;

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

const flowOf = (wantProgress: boolean) =>
  ({ connector: 'webdav', kind: wantProgress ? 'progress' : 'notes' }) as const;

export const useFileSync = (bookKey: string) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const getViewsById = useReaderStore((s) => s.getViewsById);
  const getView = useReaderStore((s) => s.getView);
  const getViewSettings = useReaderStore((s) => s.getViewSettings);
  const setViewSettings = useReaderStore((s) => s.setViewSettings);
  const stylesheetsUpdatedAt = useReaderStore(
    (s) => s.getViewSettings(bookKey)?.userStylesheetsUpdatedAt,
  );
  const ttsRolesUpdatedAt = useReaderStore((s) => s.getViewSettings(bookKey)?.ttsRoles?.updatedAt);
  const getConfig = useBookDataStore((s) => s.getConfig);
  const setConfig = useBookDataStore((s) => s.setConfig);
  const getBookData = useBookDataStore((s) => s.getBookData);
  const saveConfig = useBookDataStore((s) => s.saveConfig);
  // Reactive: triggers the auto-push effect on page turns.
  const progress = useBookProgress(bookKey);

  const active = getActiveFileSyncBackends(settings).length > 0;

  /** Flips true on the first local change after a push, false right before each push. */
  const dirtyRef = useRef(false);
  /** Last successful pull timestamp; gates window-focus and open-book pulls. */
  const lastPulledAtRef = useRef(0);
  const hasPulledOnce = useRef(false);
  /** Engines whose config is merged here. */
  const pulledRef = useRef(new WeakSet<FileSyncEngine>());
  const fileSyncedRef = useRef(false);
  const coverSyncedRef = useRef(false);
  const authNotifiedRef = useRef(false);

  // Switching WebDAV off/on resets the per-book locks so a new connection
  // does a fresh pull-on-open and re-checks file/cover.
  useEffect(() => {
    hasPulledOnce.current = false;
    fileSyncedRef.current = false;
    coverSyncedRef.current = false;
    pulledRef.current = new WeakSet();
    lastPulledAtRef.current = 0;
    dirtyRef.current = false;
    authNotifiedRef.current = false;
  }, [active]);

  const strategyOf = () => {
    const raw = useSettingsStore.getState().settings.webdav?.strategy ?? 'silent';
    return raw === 'prompt' ? 'silent' : raw;
  };
  const allowsPush = () => strategyOf() !== 'receive';
  const allowsPull = () => strategyOf() !== 'send';

  // Read latest settings from the store (not the closure) when patching:
  // pull → push can fire back-to-back when a book opens, and a closure-based
  // merge could clobber a sibling write.
  const ensureDeviceId = useCallback((): string => {
    const latest = useSettingsStore.getState().settings;
    let id = latest.webdav?.deviceId;
    if (!id) {
      id = uuidv4();
      const next = { ...latest, webdav: { ...latest.webdav, deviceId: id } };
      setSettings(next);
      saveSettings(envConfig, next);
    }
    return id;
  }, [envConfig, setSettings, saveSettings]);

  const updateLastSyncedAt = useCallback(
    async (ts: number) => {
      const latest = useSettingsStore.getState().settings;
      const next = { ...latest, webdav: { ...latest.webdav, lastSyncedAt: ts } };
      setSettings(next);
      await saveSettings(envConfig, next);
    },
    [envConfig, setSettings, saveSettings],
  );

  // The engine is built asynchronously; keyed on the connection-relevant
  // settings so `lastSyncedAt` writes don't rebuild it.
  const engineKey = useMemo(() => {
    const w = settings.webdav;
    return JSON.stringify([
      !!w?.enabled,
      w?.serverUrl,
      w?.username,
      w?.password,
      w?.rootPath,
      w?.syncFolder,
    ]);
  }, [
    settings.webdav?.enabled,
    settings.webdav?.serverUrl,
    settings.webdav?.username,
    settings.webdav?.password,
    settings.webdav?.rootPath,
    settings.webdav?.syncFolder,
  ]);

  const [engine, setEngine] = useState<FileSyncEngine | null>(null);
  useEffect(() => {
    let cancelled = false;
    setEngine(null);
    if (!appService || !active) return;
    (async () => {
      const current = useSettingsStore.getState().settings;
      const provider = await createFileSyncProvider('webdav', current);
      if (!provider || cancelled) return;
      const store = createAppLocalStore({ appService, settings: current, envConfig });
      setEngine(new FileSyncEngine(provider, store));
    })();
    return () => {
      cancelled = true;
    };
    // `engineKey` captures the connection-relevant settings; the rest is read
    // fresh inside the effect so unrelated settings writes don't rebuild.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineKey, appService, envConfig]);

  const isReady = engine !== null;

  /**
   * Notify (once) that the WebDAV session expired so the user knows to
   * reconnect — a single top-right reader `hint`, not a per-failure toast.
   */
  const notifyAuthExpiredOnce = useCallback(() => {
    if (authNotifiedRef.current) return;
    authNotifiedRef.current = true;
    eventDispatcher.dispatch('hint', {
      bookKey,
      timeout: 5000,
      message: _('Cloud sync session expired'),
    });
  }, [bookKey, _]);

  const handleSyncError = useCallback(
    (label: string, e: unknown) => {
      if (e instanceof FileSyncError && e.code === 'AUTH_FAILED') notifyAuthExpiredOnce();
      console.warn(label, 'webdav', e);
    },
    [notifyAuthExpiredOnce],
  );

  /** Push the latest config (progress + booknotes) subject to field switches. */
  const pushNow = useCallback(async () => {
    if (!engine || !isReady) return;
    if (useReaderStore.getState().getViewState(bookKey)?.previewMode) return;
    const book = getBookData(bookKey)?.book;
    if (!book) return;

    const western = useSettingsStore.getState().settings.webdav;
    const wantProgress = western?.syncProgress ?? true;
    const wantNotes = western?.syncNotes ?? true;
    if (!wantProgress && !wantNotes) return;
    if (!allowsPush()) return;

    // Read live: a pull can merge a place while another upload runs.
    const config = getConfig(bookKey);
    if (!config) return;
    // It would go over a place there that couldn't be read.
    if (allowsPull() && !pulledRef.current.has(engine) && isFirstOpenPage(config)) return;
    try {
      await engine.pushBookConfig(book, config, ensureDeviceId(), {
        syncProgress: wantProgress,
        syncNotes: wantNotes,
      });
      recordFlow({ ...flowOf(wantProgress), direction: 'push', bookTitle: book.title });
      // This session is proven live — clear its expired-auth notice.
      authNotifiedRef.current = false;
      dirtyRef.current = false;
      await updateLastSyncedAt(Date.now());
    } catch (e) {
      recordFlow({
        ...flowOf(wantProgress),
        direction: 'push',
        bookTitle: book.title,
        error: describeError(e),
      });
      handleSyncError('file sync push failed', e);
    }
  }, [
    engine,
    isReady,
    bookKey,
    getConfig,
    getBookData,
    ensureDeviceId,
    updateLastSyncedAt,
    handleSyncError,
  ]);

  /** Upload the book binary when Upload Book Files is on. */
  const pushBookFileNow = useCallback(async () => {
    if (!engine || !isReady) return;
    const book = getBookData(bookKey)?.book;
    if (!book) return;
    if (!allowsPush()) return;
    if (!(useSettingsStore.getState().settings.webdav?.syncBooks ?? false)) return;
    if (fileSyncedRef.current) return;
    fileSyncedRef.current = true;
    try {
      const result = await engine.pushBookFile(book);
      recordFlow({
        connector: 'webdav',
        direction: 'push',
        kind: 'books',
        bookTitle: book.title,
        count: result.uploaded ? 1 : 0,
      });
      if (result.uploaded) await updateLastSyncedAt(Date.now());
    } catch (e) {
      fileSyncedRef.current = false;
      recordFlow({
        connector: 'webdav',
        direction: 'push',
        kind: 'books',
        bookTitle: book.title,
        error: describeError(e),
      });
      handleSyncError('file sync book push failed', e);
    }
  }, [engine, isReady, bookKey, getBookData, updateLastSyncedAt, handleSyncError]);

  /** Push the local cover image, independent of `syncBooks`. */
  const pushBookCoverNow = useCallback(async () => {
    if (!engine || !isReady) return;
    const book = getBookData(bookKey)?.book;
    if (!book) return;
    if (!allowsPush()) return;
    if (coverSyncedRef.current) return;
    coverSyncedRef.current = true;
    try {
      await engine.pushBookCover(book);
    } catch (e) {
      coverSyncedRef.current = false;
      handleSyncError('file sync cover push failed', e);
    }
  }, [engine, isReady, bookKey, getBookData, handleSyncError]);

  /** Download the remote config, merge subject to field switches, apply. */
  const pullNow = useCallback(async (): Promise<boolean> => {
    if (!engine || !isReady) return false;
    const book = getBookData(bookKey)?.book;
    if (!book || !getConfig(bookKey)) return false;
    if (!allowsPull()) return false;
    const western = useSettingsStore.getState().settings.webdav;
    const wantProgress = western?.syncProgress ?? true;
    const wantNotes = western?.syncNotes ?? true;
    if (!wantProgress && !wantNotes) return false;

    let remote: RemoteBookConfig | null = null;
    try {
      remote = await engine.readBookConfig(book);
      lastPulledAtRef.current = Date.now();
      authNotifiedRef.current = false;
    } catch (error) {
      recordFlow({
        ...flowOf(wantProgress),
        direction: 'pull',
        bookTitle: book.title,
        error: describeError(error),
      });
      handleSyncError('file sync pull failed', error);
      return false;
    }
    pulledRef.current.add(engine);

    const config = getConfig(bookKey);
    if (!config) return false;
    if (!remote) {
      await updateLastSyncedAt(Date.now());
      return false;
    }

    const before = config;
    const { config: working, notes } = mergeBookConfig(before, remote, {
      syncProgress: wantProgress,
      syncNotes: wantNotes,
    });

    const mergedNotes: BookNote[] | undefined = wantNotes ? notes : undefined;
    recordFlow({
      ...flowOf(wantProgress),
      direction: 'pull',
      bookTitle: book.title,
      count: configChanged(before, working) ? 1 : 0,
    });

    if (mergedNotes) {
      const view = getView(bookKey);
      const previousById = new Map((config.booknotes ?? []).map((n) => [n.id, n]));
      for (const note of mergedNotes) {
        const prev = previousById.get(note.id);
        if (note.type === 'annotation' && note.deletedAt && (!prev || !prev.deletedAt)) {
          getViewsById(bookKey.split('-')[0]!).forEach((v) => removeBookNoteOverlays(v, note));
        } else if (note.type === 'annotation' && !note.deletedAt && note.cfi && view) {
          try {
            view.addAnnotation(note);
          } catch {
            // The annotation may not belong to the current spine index.
          }
        }
      }
    }

    // The open book reads its view settings from the reader store, not from
    // the stored config: a pulled book CSS (#8245) and its Read Aloud
    // characters go there too. Runs before setConfig.
    const liveViewSettings = getViewSettings(bookKey);
    const stylesheets =
      liveViewSettings &&
      pickNewerUserStylesheets(liveViewSettings, working.viewSettings, liveViewSettings);
    const ttsRoles =
      liveViewSettings &&
      pickNewerTTSRoles(liveViewSettings.ttsRoles, working.viewSettings?.ttsRoles);
    if (liveViewSettings && (stylesheets || ttsRoles)) {
      setViewSettings(bookKey, {
        ...liveViewSettings,
        ...stylesheets,
        ...(ttsRoles && { ttsRoles }),
      });
    }
    setConfig(bookKey, working);

    const bookDoc = isFeedBook(book) ? getBookData(bookKey)?.bookDoc : undefined;
    const isMissing = (location?: string) =>
      !!bookDoc && !!location && lacksArticle(bookDoc, location);
    const { location } = working;
    const isPrimary = useReaderStore.getState().getViewState(bookKey)?.isPrimary;
    const shown = bookDoc && isPrimary && getBookProgress(bookKey)?.location;
    const isElsewhere = !!shown && shown !== config.location;
    if (
      bookDoc &&
      isMissing(location) &&
      awaitsFeedUpdate(bookKey, bookDoc) &&
      !(await showFeedUpdate(envConfig, bookKey))
    ) {
      return true;
    }
    const hasTurned = getConfig(bookKey)?.location !== location;
    if (remoteProgressApplied(config.location, location) || isElsewhere) {
      const view = getView(bookKey);
      const previewing = useReaderStore.getState().getViewState(bookKey)?.previewMode;
      if (view && !previewing && !hasTurned && !isMissing(location)) {
        await view.goTo(location!);
        eventDispatcher.dispatch('hint', {
          bookKey,
          message: _('Reading Progress Synced'),
        });
      }
    }
    const latest = getConfig(bookKey);
    if (latest) {
      await saveConfig(envConfig, bookKey, latest, useSettingsStore.getState().settings);
    }
    await updateLastSyncedAt(Date.now());
    return true;
  }, [
    engine,
    isReady,
    bookKey,
    getConfig,
    getBookData,
    getView,
    getViewsById,
    getViewSettings,
    setViewSettings,
    setConfig,
    saveConfig,
    envConfig,
    updateLastSyncedAt,
    handleSyncError,
    _,
  ]);

  // Stash the latest callbacks in a ref so the event-bridge effect doesn't
  // re-bind on every render.
  const syncRefs = useRef({ pushNow, pullNow, pushBookFileNow, pushBookCoverNow });
  useEffect(() => {
    syncRefs.current = { pushNow, pullNow, pushBookFileNow, pushBookCoverNow };
  }, [pushNow, pullNow, pushBookFileNow, pushBookCoverNow]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const debouncedPush = useCallback(
    debounce(() => {
      if (!dirtyRef.current) return;
      syncRefs.current.pushNow();
    }, PUSH_DEBOUNCE_MS),
    [],
  );

  const markDirtyAndSchedule = useCallback(() => {
    dirtyRef.current = true;
    debouncedPush();
  }, [debouncedPush]);

  // A first page waits for a pull that works (see pushNow). When no place came
  // with it, the page goes out now: nothing else would send it.
  const pullAgain = useCallback(async () => {
    await syncRefs.current.pullNow();
    if (dirtyRef.current && isFirstOpenPage(getConfig(bookKey))) await syncRefs.current.pushNow();
  }, [bookKey, getConfig]);

  // Pull once on book open (waiting for a known location), then push if the
  // remote was empty so the per-book directory is created on first use. The
  // book-file/cover uploads ride along on the same trigger.
  useEffect(() => {
    if (!isReady) return;
    if (!progress?.location) return;
    if (hasPulledOnce.current) return;
    hasPulledOnce.current = true;
    if (Date.now() - lastPulledAtRef.current < OPEN_PULL_SKIP_MS) return;
    (async () => {
      const merged = await syncRefs.current.pullNow();
      // No remote place came, or this is still the first page: push so the
      // per-book directory and config exist on the server.
      if (!merged || isFirstOpenPage(getConfig(bookKey))) {
        dirtyRef.current = true;
        await syncRefs.current.pushNow();
      }
      await Promise.all([syncRefs.current.pushBookCoverNow(), syncRefs.current.pushBookFileNow()]);
    })();
  }, [isReady, progress?.location]);

  // Auto-push on progress changes (debounced; the dirty check short-circuits).
  useEffect(() => {
    if (!isReady) return;
    if (!progress?.location) return;
    markDirtyAndSchedule();
  }, [isReady, progress?.location, markDirtyAndSchedule]);

  // Applying the book's own CSS (#8245) or changing its Read Aloud characters
  // turns no page, so it schedules its own push.
  useEffect(() => {
    if (!isReady || !(stylesheetsUpdatedAt || ttsRolesUpdatedAt)) return;
    markDirtyAndSchedule();
  }, [isReady, stylesheetsUpdatedAt, ttsRolesUpdatedAt, markDirtyAndSchedule]);

  // Booknote mutations: hash on length + max(updatedAt, deletedAt) so a pure
  // re-render with a fresh array reference doesn't fire a push.
  const config = getConfig(bookKey);
  const booknoteFingerprint = useMemo(() => {
    const notes = config?.booknotes ?? [];
    let max = 0;
    for (const n of notes) {
      const t = Math.max(n.updatedAt ?? 0, n.deletedAt ?? 0);
      if (t > max) max = t;
    }
    return `${notes.length}:${max}`;
  }, [config?.booknotes]);
  useEffect(() => {
    if (!isReady) return;
    // The first render after a pull populates booknotes; don't treat as an edit.
    if (Date.now() - lastPulledAtRef.current < 1_000) return;
    markDirtyAndSchedule();
  }, [isReady, booknoteFingerprint, markDirtyAndSchedule]);

  // Manual triggers: settings UI / reader-close can dispatch these.
  useEffect(() => {
    const handlePush = (event: CustomEvent) => {
      if (event.detail?.bookKey && event.detail.bookKey !== bookKey) return;
      dirtyRef.current = true;
      fileSyncedRef.current = false;
      coverSyncedRef.current = false;
      debouncedPush.flush();
      syncRefs.current.pushBookFileNow();
      syncRefs.current.pushBookCoverNow();
    };
    const handlePull = (event: CustomEvent) => {
      if (event.detail?.bookKey && event.detail.bookKey !== bookKey) return;
      lastPulledAtRef.current = 0;
      hasPulledOnce.current = false;
      void pullAgain();
    };
    eventDispatcher.on('push-file-sync', handlePush);
    eventDispatcher.on('pull-file-sync', handlePull);
    eventDispatcher.on('flush-file-sync', handlePush);
    return () => {
      eventDispatcher.off('push-file-sync', handlePush);
      eventDispatcher.off('pull-file-sync', handlePull);
      eventDispatcher.off('flush-file-sync', handlePush);
    };
  }, [bookKey, debouncedPush, pullAgain]);

  // Window blur ⇒ push pending changes. Window focus ⇒ pull (cooldown-gated).
  useWindowActiveChanged((isActive) => {
    if (!isReady) return;
    if (isActive) {
      if (Date.now() - lastPulledAtRef.current < PULL_COOLDOWN_MS) return;
      void pullAgain();
    } else if (dirtyRef.current) {
      debouncedPush.flush();
    }
  });

  // Flush any pending debounced push when the hook unmounts (book closed).
  useEffect(() => {
    return () => {
      debouncedPush.flush();
    };
  }, [debouncedPush]);

  return { pushNow, pullNow };
};

export default useFileSync;
