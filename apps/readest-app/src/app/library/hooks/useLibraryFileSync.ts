import { useEffect, useMemo, useRef } from 'react';
import { useWindowActiveChanged } from '@/app/reader/hooks/useWindowActiveChanged';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { debounce } from '@/utils/debounce';
import { getActiveFileSyncBackends } from '@/services/sync/cloudSyncProvider';
import { runFileLibrarySyncPass } from '@/services/sync/file/runLibrarySync';

/**
 * Library-scoped auto-sync for the single WebDAV backend.
 *
 * The reader's per-book `useFileSync` keeps a book's progress/notes in sync
 * while reading, but never touches the shared `library.json` index. This hook
 * runs a sync pass whenever the library changes — importing, deleting, or
 * closing a book all mutate the library array — so `library.json` (book
 * metadata + tombstones) stays current on the server. On first
 * load (including an empty local library) the debounced pass pulls remote
 * `library.json` and shelves its books.
 *
 * All the execution (engine construction, device ids, strategy, progress,
 * failure handling, the held mutex) lives in
 * {@link runFileLibrarySyncPass}. This hook only decides WHEN to run.
 */

/** Quiet window before an auto library sync fires; collapses import bursts. */
const SYNC_DEBOUNCE_MS = 5_000;

export const useLibraryFileSync = () => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const settings = useSettingsStore((s) => s.settings);
  const customFonts = useSettingsStore((s) => s.settings?.customFonts);
  const library = useLibraryStore((s) => s.library);
  const libraryLoaded = useLibraryStore((s) => s.libraryLoaded);

  const hasWebDAV = getActiveFileSyncBackends(settings).length > 0;

  // Keep one stable debounced trigger that always calls the latest pass (via
  // ref), so it isn't recreated — and lost — on every settings change.
  const passRef = useRef<() => void>(() => {});
  passRef.current = () => void runFileLibrarySyncPass(envConfig, _);
  const debouncedSync = useMemo(() => debounce(() => passRef.current(), SYNC_DEBOUNCE_MS), []);
  // Leaving the screen inside the quiet window (opening a book right after an
  // import) runs the waiting pass now. Cancelling it kept a new book out of
  // library.json until the user next sat on this screen for 5 s (#7464).
  useEffect(() => () => debouncedSync.flush(), [debouncedSync]);

  useWindowActiveChanged((active) => {
    if (active && hasWebDAV && libraryLoaded) {
      debouncedSync.cancel();
      passRef.current();
    }
  });

  // Library changes — import (adds a row), delete (sets deletedAt), book close
  // (bumps updatedAt) — all mutate `library`, so this single effect covers them
  // plus the initial load pull. A custom font import or delete saves a new
  // `customFonts` list, and the pass carries fonts too (#7793).
  useEffect(() => {
    if (!hasWebDAV || !libraryLoaded) return;
    debouncedSync();
  }, [library, customFonts, libraryLoaded, hasWebDAV, debouncedSync]);
};
