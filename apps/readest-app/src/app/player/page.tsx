'use client';

import clsx from 'clsx';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';

import type { Book } from '@/types/book';
import type { AudiobookController } from '@/services/audiobook/AudiobookController';
import { openM4bAudiobookSession } from '@/services/audiobook/openM4bAudiobook';
import { useEnv } from '@/context/EnvContext';
import { useAppShellVisible } from '@/context/AppShellContext';
import { useAppRouter } from '@/hooks/useAppRouter';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';
import { useLibrary } from '@/hooks/useLibrary';
import { useOpenLaunchLinks } from '@/hooks/useOpenLaunchLinks';
import { useTheme } from '@/hooks/useTheme';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { useThemeStore } from '@/store/themeStore';
import { isAudiobook } from '@/utils/audiobook';
import { getHorizontalInsetStyle } from '@/utils/insets';
import { notifyLaunchReady } from '@/utils/launchReady';
import { navigateToLibrary, navigateToReader } from '@/utils/nav';
import { showToastAfterNavigation, Toast } from '@/components/Toast';
import Spinner from '@/components/Spinner';
import PlayerView from './components/PlayerView';

type AudiobookSession = { bookKey: string; controller: AudiobookController };
type OpenResult = { result: AudiobookSession | null };

const PlayerRoute = () => {
  const router = useAppRouter();
  const searchParams = useSearchParams();
  const { envConfig, appService } = useEnv();
  const { libraryLoaded } = useLibrary();
  // Picking another book from the Android Auto browse tree, or a widget tap,
  // while the player is open arrives as a deep link. Without this the
  // selection lands on a route with nobody listening for it.
  useOpenLaunchLinks();
  const { safeAreaInsets, isRoundedWindow, isIPhoneDuo } = useThemeStore();
  const _ = useTranslation();
  useTheme({ systemUIVisible: false });
  // The player, or the spinner of one still opening.
  const appShellVisible = useAppShellVisible();
  useEffect(() => {
    if (appShellVisible) notifyLaunchReady();
  }, [appShellVisible]);

  const id = searchParams?.get('id') ?? '';

  // Local copy, set once per genuine `id` change inside the effect below -
  // NOT a reactive subscription to the library store. Title/author/cover
  // never meaningfully change mid-session, and subscribing to the whole
  // store here (as an earlier version of this route did) re-rendered on
  // EVERY unrelated library write, including this very session's own
  // AbsProgressSyncer#cacheLocally call on pause/tick - which handed the
  // open effect below (keyed on book identity) a fresh `book` reference
  // every ~15s and, worse, on every pause, and caused it to replay.
  const [book, setBook] = useState<Book | undefined>(undefined);
  const [session, setSession] = useState<AudiobookSession | null>(null);
  // Caches the in-flight open by book selection (see selectionRef) rather
  // than a bare boolean/ref flag. React StrictMode's dev-only effect ->
  // cleanup -> effect replay
  // keeps this ref alive across the cycle (unlike a real unmount), so a
  // boolean guard set before the first await and never cleared left the
  // replayed effect seeing "already opening" and returning early forever,
  // while the first run's own result was discarded by its own `cancelled`
  // flag - the session never reached state and the route spun on the
  // spinner permanently. Caching the promise itself means the replay joins
  // the SAME open instead of either silently no-op'ing or racing a second,
  // independent claim for the same book.
  const openingRef = useRef<{ selection: object | null; promise: Promise<OpenResult> } | null>(
    null,
  );
  // False once the listener leaves this route. An open still in flight then
  // drops out instead of claiming the session, which would stop whatever
  // they chose since (#9199). StrictMode's replay sets it back before any
  // open gets that far.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // A new object for each book this player is switched to (a launch link can
  // switch it in place), kept through StrictMode's replay. An open started
  // for an earlier one drops out the same way.
  const selectionRef = useRef<{ id: string } | null>(null);
  const isCurrentSelection = () => {
    const selection = selectionRef.current;
    return () => mountedRef.current && selectionRef.current === selection;
  };
  // For an error that sends the listener back to the library: a `toast` event
  // would go with this page before it could be read (#9411). One who has left
  // already is told nothing.
  const errorInLibrary = (isCurrent: () => boolean) => (message: string) => {
    if (isCurrent()) showToastAfterNavigation({ type: 'error', message, timeout: 5000 });
  };

  useEffect(() => {
    if (!libraryLoaded) return;
    if (selectionRef.current?.id !== id) selectionRef.current = { id };
    // Read fresh rather than subscribing: this effect must key ONLY on `id`
    // (see the `book` state comment above) or the same re-render storm that
    // caused the frozen-session bug this replaced would just move here.
    const resolvedBook = id ? useLibraryStore.getState().getBookByHash(id) : undefined;
    if (!resolvedBook) {
      navigateToLibrary(router);
      return;
    }
    if (!isAudiobook(resolvedBook)) {
      navigateToReader(router, [resolvedBook.hash]);
      return;
    }
    setBook(resolvedBook);

    setSession(null);

    if (openingRef.current?.selection !== selectionRef.current) {
      const isCurrent = isCurrentSelection();
      const showError = errorInLibrary(isCurrent);
      openingRef.current = {
        selection: selectionRef.current,
        promise: (async (): Promise<OpenResult> => {
          const activeAppService = appService ?? (await envConfig.getAppService());
          return {
            result: await openM4bAudiobookSession({
              appService: activeAppService,
              book: resolvedBook,
              isCurrent,
            }).catch((error) => {
              // A file gone from the device: say so and go back to the
              // library, as when a server can't be reached.
              console.warn('Failed to open the M4B audiobook:', error);
              showError(_('Failed to open the book file'));
              return null;
            }),
          };
        })(),
      };
    }

    let cancelled = false;
    openingRef.current.promise.then(({ result }) => {
      if (cancelled) return;
      if (!result) {
        navigateToLibrary(router);
        return;
      }
      setSession(result);
      // `.then()` can fire again for an ALREADY-SETTLED promise (StrictMode's
      // replay reattaches to it rather than racing a second claim - see the
      // ref comment above), so this can run well after the session was
      // claimed. Gating on the controller's CURRENT state instead of a flag
      // frozen at claim time is what makes that safe: 'stopped' only ever
      // means "never started" for an AudiobookController (unlike TTS, it is
      // not a transient mid-playback value here), so this fires start()
      // exactly once, on first open, and never resumes audio the user has
      // since paused.
      if (result.controller.state === 'stopped') {
        void result.controller.start();
      }
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, libraryLoaded]);

  const handleGoBack = () => {
    // A direct deep link (external share, cold app start) has nowhere for
    // router.back() to land - it would either no-op or exit the app/webview.
    // Mirrors the same window.history.length check src/app/error.tsx uses.
    if (window.history.length > 1) {
      router.back();
    } else {
      navigateToLibrary(router);
    }
  };
  // Route Android Back through the same action as the header button.
  useKeyDownActions({ onCancel: handleGoBack });

  return (
    <div
      className={clsx(
        'bg-base-100 full-height relative select-none overflow-hidden',
        appService?.hasRoundedWindow && isRoundedWindow && 'window-border rounded-window',
      )}
      style={{
        paddingTop: `${safeAreaInsets?.top || 0}px`,
        paddingBottom: `${safeAreaInsets?.bottom || 0}px`,
        // Clear iPhone Duo's side status strip (#6307).
        ...getHorizontalInsetStyle(safeAreaInsets, isIPhoneDuo),
      }}
    >
      {libraryLoaded && book && isAudiobook(book) && session ? (
        <PlayerView
          book={book}
          bookKey={session.bookKey}
          controller={session.controller}
          onGoBack={handleGoBack}
        />
      ) : (
        <Spinner loading />
      )}
      <Toast />
    </div>
  );
};

const PlayerPage = () => {
  return (
    <Suspense fallback={<div className='full-height bg-base-100 launching:bg-transparent' />}>
      <PlayerRoute />
    </Suspense>
  );
};

export default PlayerPage;
