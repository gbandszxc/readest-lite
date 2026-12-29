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
import { isFirstOpenPage, getPositionTime } from '@/utils/positionTime';
import type { BookNote } from '@/types/book';
import { recordFlow } from '@/services/sync/dataFlow/log';
import { isFeedBook } from '@/services/rss/feedBookUrl';
import { lacksArticle } from '@/services/rss/feedReader';
import { awaitsFeedUpdate, showFeedUpdate } from '../utils/feedUpdate';
import { FileSyncEngine } from '@/services/sync/file/engine';
import { configChanged, matchesRemoteConfig, mergeBookConfig } from '@/services/sync/file/merge';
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
 *   - Batch turns for up to a minute. Edits have their own shorter deadline.
 *   - Refresh on open and every return to the foreground.
 *
 * Strategy semantics:
 *   - 'silent' (default): always push and always pull, latest writer wins
 *   - 'send':   push only, never pull
 *   - 'receive': pull only, never push
 *   - 'prompt': not implemented — falls back to 'silent'
 */

const PROGRESS_IDLE_MS = 15_000;
const PROGRESS_MAX_WAIT_MS = 60_000;
const EDIT_IDLE_MS = 2_000;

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

  /** Stays dirty until the latest revision has been uploaded successfully. */
  const dirtyRef = useRef(false);
  const notes = useBookDataStore((s) => s.getConfig(bookKey)?.booknotes);
  const lastNotes = useRef(notes);
  const hasPulledOnce = useRef(false);
  const pendingPush = useRef<{ version: number; write: Promise<void> } | null>(null);
  const revision = useRef(0);
  const publishedAt = useRef(0);
  const fileSyncedRef = useRef(false);
  const coverSyncedRef = useRef(false);
  const authNotifiedRef = useRef(false);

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

  // Switching WebDAV off/on resets the per-book locks so a new connection
  // does a fresh pull-on-open and re-checks file/cover.
  useEffect(() => {
    hasPulledOnce.current = false;
    fileSyncedRef.current = false;
    coverSyncedRef.current = false;
    revision.current++;
    publishedAt.current = 0;
    lastNotes.current = getConfig(bookKey)?.booknotes;
    dirtyRef.current = false;
    authNotifiedRef.current = false;
  }, [active, engineKey]);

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
  const writeConfig = useCallback(async () => {
    if (!engine || !isReady) return;
    if (useReaderStore.getState().getViewState(bookKey)?.previewMode) return;
    const book = getBookData(bookKey)?.book;
    if (!book) return;

    const western = useSettingsStore.getState().settings.webdav;
    const wantProgress = western?.syncProgress ?? true;
    const wantNotes = western?.syncNotes ?? true;
    if (!western?.enabled || (!wantProgress && !wantNotes)) return;
    if (!allowsPush()) return;

    const version = revision.current;
    const local = getConfig(bookKey);
    if (!local) return;
    try {
      // Another device may have advanced since the opening pull. A failed
      // read leaves the pending edit for the next foreground/close attempt.
      const remote = allowsPull() ? await engine.readBookConfig(book) : null;
      const switches = {
        syncProgress: wantProgress,
        syncNotes: wantNotes,
        ...(western?.syncPreset === 'progress' && { progressOnly: true }),
      };
      const live = useSettingsStore.getState().settings.webdav;
      if (
        version !== revision.current ||
        !allowsPush() ||
        !live?.enabled ||
        live.syncPreset !== western.syncPreset ||
        live.syncProgress !== western.syncProgress ||
        live.syncNotes !== western.syncNotes ||
        live.strategy !== western.strategy
      )
        return;
      const config = remote ? mergeBookConfig(local, remote, switches).config : local;
      if (remote && matchesRemoteConfig(config, remote, switches)) {
        dirtyRef.current = false;
        return;
      }
      await engine.pushBookConfig(
        book,
        config,
        ensureDeviceId(),
        switches,
        allowsPull() ? remote : undefined,
      );
      const at = getPositionTime(config);
      if (
        wantProgress &&
        at &&
        at > publishedAt.current &&
        at === getPositionTime(local) &&
        !isFirstOpenPage(config) &&
        config.progress
      ) {
        await engine
          .publishResume(book, config)
          .catch((error) => console.warn('WebDAV resume hint failed', error));
        publishedAt.current = at;
      }
      recordFlow({ ...flowOf(wantProgress), direction: 'push', bookTitle: book.title });
      // This session is proven live — clear its expired-auth notice.
      authNotifiedRef.current = false;
      if (version === revision.current) dirtyRef.current = false;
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

  // A blur, a close and a timer can all request the same revision while its PUT is in flight.
  const pushNow = useCallback(async () => {
    const previous = pendingPush.current;
    const version = revision.current;
    if (previous?.version === version) return previous.write;
    const write = previous ? previous.write.then(writeConfig) : writeConfig();
    pendingPush.current = { version, write };
    try {
      await write;
    } finally {
      if (pendingPush.current?.write === write) pendingPush.current = null;
    }
  }, [writeConfig]);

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
    if (useSettingsStore.getState().settings.webdav?.syncPreset === 'progress') return;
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
  const pullNow = useCallback(async (): Promise<boolean | undefined> => {
    if (!engine || !isReady) return false;
    const book = getBookData(bookKey)?.book;
    if (!book || !getConfig(bookKey)) return false;
    if (!allowsPull()) return false;
    const western = useSettingsStore.getState().settings.webdav;
    const wantProgress = western?.syncProgress ?? true;
    const wantNotes = western?.syncNotes ?? true;
    if (!western?.enabled || (!wantProgress && !wantNotes)) return false;

    let remote: RemoteBookConfig | null = null;
    try {
      remote = await engine.readBookConfig(book);
      authNotifiedRef.current = false;
    } catch (error) {
      recordFlow({
        ...flowOf(wantProgress),
        direction: 'pull',
        bookTitle: book.title,
        error: describeError(error),
      });
      handleSyncError('file sync pull failed', error);
      // No successful read: never treat a network error as an empty file.
      return undefined;
    }
    const live = useSettingsStore.getState().settings.webdav;
    if (
      !live?.enabled ||
      !allowsPull() ||
      live.syncPreset !== western.syncPreset ||
      live.syncProgress !== western.syncProgress ||
      live.syncNotes !== western.syncNotes ||
      live.serverUrl !== western.serverUrl ||
      live.username !== western.username ||
      live.rootPath !== western.rootPath ||
      live.syncFolder !== western.syncFolder
    )
      return undefined;
    // A pulled position was already published by its reader.
    const remoteAt = getPositionTime(remote?.config);
    if (remoteAt && wantProgress) publishedAt.current = Math.max(publishedAt.current, remoteAt);

    const config = getConfig(bookKey);
    if (!config) return false;
    if (!remote) {
      if (!allowsPush()) await updateLastSyncedAt(Date.now());
      return false;
    }

    const before = config;
    const switches = {
      syncProgress: wantProgress,
      syncNotes: wantNotes,
      progressOnly: western.syncPreset === 'progress',
    };
    // A feed can still need to jump to an article that arrived since the last pull.
    if (!isFeedBook(book) && matchesRemoteConfig(before, remote, switches)) {
      dirtyRef.current = false;
      recordFlow({ ...flowOf(wantProgress), direction: 'pull', bookTitle: book.title, count: 0 });
      await updateLastSyncedAt(Date.now());
      return true;
    }
    const { config: working, notes } = mergeBookConfig(before, remote, switches);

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
    // The store filters unanchored notes, so keep the array it actually accepted.
    lastNotes.current = getConfig(bookKey)?.booknotes;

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

  // Both deadlines send the same config. Whichever fires first consumes both timers.
  const schedule = useMemo(() => {
    const cancel = () => {
      turns.cancel();
      edits.cancel();
    };
    const flush = () => {
      cancel();
      return dirtyRef.current ? syncRefs.current.pushNow() : pendingPush.current?.write;
    };
    const turns = debounce(flush, PROGRESS_IDLE_MS, {
      emitLast: true,
      maxWait: PROGRESS_MAX_WAIT_MS,
    });
    const edits = debounce(flush, EDIT_IDLE_MS, { emitLast: true, maxWait: 10_000 });
    return {
      changed: (kind: 'turn' | 'edit') => {
        revision.current++;
        dirtyRef.current = true;
        if (kind === 'turn') turns();
        else edits();
      },
      cancel,
      flush,
      flushPending: () => {
        if (turns.pending() || edits.pending()) void flush();
      },
    };
  }, []);

  // A first page waits for a pull that works (see pushNow). When no place came
  // with it, the page goes out now: nothing else would send it.
  const pullAgain = useCallback(async () => {
    const result = await syncRefs.current.pullNow();
    if (result !== undefined && dirtyRef.current) await schedule.flush();
  }, [schedule]);

  // Pull once on book open (waiting for a known location), then push if the
  // remote was empty so the per-book directory is created on first use. The
  // book-file/cover uploads ride along on the same trigger.
  useEffect(() => {
    if (!isReady) return;
    if (!progress?.location) return;
    if (hasPulledOnce.current) return;
    hasPulledOnce.current = true;
    (async () => {
      const merged = await syncRefs.current.pullNow();
      // Create missing data, but don't resubmit a first page already on the server.
      if (merged === false || (merged && dirtyRef.current && isFirstOpenPage(getConfig(bookKey)))) {
        dirtyRef.current = true;
        await schedule.flush();
      }
      await Promise.all([syncRefs.current.pushBookCoverNow(), syncRefs.current.pushBookFileNow()]);
    })();
  }, [isReady, progress?.location, schedule]);

  // Auto-push on progress changes (debounced; the dirty check short-circuits).
  useEffect(() => {
    if (!isReady) return;
    if (!progress?.location) return;
    if (useSettingsStore.getState().settings.webdav?.syncProgress !== false) {
      schedule.changed('turn');
    }
  }, [isReady, progress?.location, schedule]);

  // Applying the book's own CSS (#8245) or changing its Read Aloud characters
  // turns no page, so it schedules its own push.
  useEffect(() => {
    if (!isReady || !(stylesheetsUpdatedAt || ttsRolesUpdatedAt)) return;
    if (useSettingsStore.getState().settings.webdav?.syncPreset !== 'progress') {
      schedule.changed('edit');
    }
  }, [isReady, stylesheetsUpdatedAt, ttsRolesUpdatedAt, schedule]);

  // A peer's clock can be ahead. Comparing only the latest timestamp misses
  // edits to any other note, even after a successful pull.
  useEffect(() => {
    const previous = lastNotes.current;
    lastNotes.current = notes;
    if (!isReady || previous === notes) return;
    const webdav = useSettingsStore.getState().settings.webdav;
    if (webdav?.syncNotes !== false && webdav?.syncPreset !== 'progress') {
      schedule.changed('edit');
    }
  }, [isReady, notes, schedule]);

  // Manual triggers: settings UI / reader-close can dispatch these.
  useEffect(() => {
    const handlePush = async (event: CustomEvent) => {
      if (event.detail?.bookKey && event.detail.bookKey !== bookKey) return;
      if (event.type === 'flush-file-sync') {
        await schedule.flush();
        return;
      }
      schedule.cancel();
      dirtyRef.current = true;
      fileSyncedRef.current = false;
      coverSyncedRef.current = false;
      await pullAgain();
      void syncRefs.current.pushBookFileNow();
      void syncRefs.current.pushBookCoverNow();
    };
    const handlePull = (event: CustomEvent) => {
      if (event.detail?.bookKey && event.detail.bookKey !== bookKey) return;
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
  }, [bookKey, schedule, pullAgain]);

  // The user may have switched devices even on a short background trip.
  useWindowActiveChanged((isActive) => {
    if (!isReady) return;
    if (isActive) {
      void pullAgain();
    } else {
      void schedule.flush();
    }
  });

  useEffect(() => schedule.flushPending, [schedule]);

  return { pushNow, pullNow };
};

export default useFileSync;
