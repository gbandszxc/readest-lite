import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { Book } from '@/types/book';
const mocks = vi.hoisted(() => ({
  openM4bAudiobookSession: vi.fn(),
  id: 'h1',
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(`id=${mocks.id}`),
}));

vi.mock('@/hooks/useAppRouter', () => ({
  useAppRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

// The player mounts the deep-link listener so an Android Auto selection (or a
// widget tap) also works from this route. It has its own tests and pulls in
// the whole book-transfer stack, so stub it out here.
vi.mock('@/hooks/useOpenLaunchLinks', () => ({
  useOpenLaunchLinks: () => {},
}));

vi.mock('@/hooks/useLibrary', () => ({
  useLibrary: () => ({ libraryLoaded: true }),
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => undefined,
}));

vi.mock('@/store/themeStore', () => ({
  useThemeStore: () => ({ safeAreaInsets: { top: 0, bottom: 0 }, isRoundedWindow: false }),
}));

const appService = {};
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: { getAppService: async () => appService }, appService }),
}));

vi.mock('@/services/audiobook/openM4bAudiobook', () => ({
  openM4bAudiobookSession: mocks.openM4bAudiobookSession,
}));

vi.mock('@/utils/nav', () => ({
  navigateToLibrary: vi.fn(),
  navigateToReader: vi.fn(),
}));

vi.mock('@/components/Toast', () => ({
  Toast: () => null,
  showToastAfterNavigation: vi.fn(),
}));
vi.mock('@/components/Spinner', () => ({
  default: ({ loading }: { loading: boolean }) => (loading ? <div data-testid='spinner' /> : null),
}));
// A bare stub (this route's own test focus is page.tsx, not PlayerView -
vi.mock('@/app/player/components/PlayerView', () => ({
  default: ({ bookKey }: { bookKey: string }) => <div data-testid='player-view'>{bookKey}</div>,
}));
import { useLibraryStore } from '@/store/libraryStore';
import { showToastAfterNavigation } from '@/components/Toast';
import { navigateToLibrary } from '@/utils/nav';
import PlayerPage from '@/app/player/page';

const book: Book = {
  hash: 'h1',
  format: 'M4B',
  filePath: 'book.m4b',
  title: 'Pride and Prejudice',
  author: 'Jane Austen',
  createdAt: 0,
  updatedAt: 0,
};
describe('PlayerPage under React StrictMode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useLibraryStore.getState().setLibrary([book]);
  });

  afterEach(() => {
    cleanup();
    useLibraryStore.getState().setLibrary([]);
  });

  it('resolves the session and renders the player through StrictMode double-invoked effects', async () => {
    const start = vi.fn().mockResolvedValue(undefined);
    mocks.openM4bAudiobookSession.mockResolvedValue({
      bookKey: 'h1-abc123',
      controller: { kind: 'audiobook', state: 'stopped', start },
    });

    render(
      <StrictMode>
        <PlayerPage />
      </StrictMode>,
    );

    // Pre-fix, this never settles: the spinner spins forever and
    // openM4bAudiobookSession's result is discarded by the stale `cancelled`
    // flag from the replayed effect's own (never-cleared) guard.
    await waitFor(() => expect(screen.getByTestId('player-view')).toBeTruthy());
    expect(screen.getByTestId('player-view').textContent).toBe('h1-abc123');

    // Exactly one open, and exactly one start() - not a second independent
    // claim, and not a second (frozen-flag) resume - racing the first.
    expect(mocks.openM4bAudiobookSession).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('does not resume playback when a library-store write hands the route a new book reference for the same hash', async () => {
    const start = vi.fn().mockResolvedValue(undefined);
    const controller: { kind: 'audiobook'; state: string; start: typeof start } = {
      kind: 'audiobook',
      state: 'stopped',
      start,
    };
    mocks.openM4bAudiobookSession.mockResolvedValue({ bookKey: 'h1-abc123', controller });

    render(<PlayerPage />);

    await waitFor(() => expect(screen.getByTestId('player-view')).toBeTruthy());
    expect(mocks.openM4bAudiobookSession).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);

    // The user taps pause in the player - the controller's own state moves
    // out of 'stopped' before anything else happens.
    controller.state = 'paused';

    // AbsProgressSyncer#cacheLocally writes a NEW book object for the SAME
    // hash into the library store unconditionally on pause (and every ~15s
    // tick while playing) - via the real store, so a component that still
    // subscribed reactively to it (as the pre-fix route did) would actually
    // re-render from this, the same way it would in production.
    act(() => {
      useLibraryStore.getState().setLibrary([{ ...book, progress: [10, 100] }]);
    });

    // Give any effect replay a chance to run and any reattached promise
    // handler a chance to resolve.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.openM4bAudiobookSession).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
  });
});

// #9199: an open still in flight when the listener leaves its player would
// claim the session later and stop whatever they chose since.
describe('PlayerPage leaving an audiobook that is still opening', () => {
  const pendingOpens = () => {
    const inputs: Array<{ isCurrent?: () => boolean }> = [];
    mocks.openM4bAudiobookSession.mockImplementation((input: { isCurrent?: () => boolean }) => {
      inputs.push(input);
      return new Promise(() => {});
    });
    return inputs;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.id = 'h1';
    useLibraryStore.getState().setLibrary([book, { ...book, hash: 'h2', filePath: 'book2.m4b' }]);
  });

  afterEach(() => {
    cleanup();
    mocks.id = 'h1';
    useLibraryStore.getState().setLibrary([]);
  });

  it('drops an imported M4B still opening once the listener leaves the player', async () => {
    const inputs: Array<{ isCurrent?: () => boolean }> = [];
    mocks.openM4bAudiobookSession.mockImplementation((input: { isCurrent?: () => boolean }) => {
      inputs.push(input);
      return new Promise(() => {});
    });
    useLibraryStore.getState().setLibrary([{ ...book, format: 'M4B', filePath: undefined }]);

    const { unmount } = render(<PlayerPage />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    expect(inputs[0]!.isCurrent?.()).toBe(true);

    unmount();

    expect(inputs[0]!.isCurrent?.()).toBe(false);
  });

  it('says nothing when an M4B the listener has left fails to open', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let fail: (error: Error) => void = () => {};
    mocks.openM4bAudiobookSession.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    useLibraryStore.getState().setLibrary([{ ...book, format: 'M4B', filePath: undefined }]);

    const { unmount } = render(<PlayerPage />);
    await waitFor(() => expect(mocks.openM4bAudiobookSession).toHaveBeenCalled());
    unmount();
    fail(new Error('Book file not found'));

    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(showToastAfterNavigation).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('says so when an imported M4B can no longer be opened (#9153)', async () => {
    mocks.openM4bAudiobookSession.mockRejectedValue(new Error('Book file not found'));
    useLibraryStore.getState().setLibrary([{ ...book, format: 'M4B', filePath: undefined }]);

    render(<PlayerPage />);

    await waitFor(() => expect(navigateToLibrary).toHaveBeenCalled());
    expect(showToastAfterNavigation).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', message: 'Failed to open the book file' }),
    );
  });

  it('drops the open once the player switches to another book', async () => {
    const inputs = pendingOpens();

    const { rerender } = render(<PlayerPage />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    mocks.id = 'h2';
    rerender(<PlayerPage />);
    await waitFor(() => expect(inputs).toHaveLength(2));

    expect(inputs[0]!.isCurrent?.()).toBe(false);
    expect(inputs[1]!.isCurrent?.()).toBe(true);
  });

  it('keeps the first open dropped when the player switches away and back', async () => {
    const inputs = pendingOpens();

    const { rerender } = render(<PlayerPage />);
    await waitFor(() => expect(inputs).toHaveLength(1));
    mocks.id = 'h2';
    rerender(<PlayerPage />);
    await waitFor(() => expect(inputs).toHaveLength(2));
    mocks.id = 'h1';
    rerender(<PlayerPage />);
    await waitFor(() => expect(inputs).toHaveLength(3));

    expect(inputs[0]!.isCurrent?.()).toBe(false);
    expect(inputs[2]!.isCurrent?.()).toBe(true);
  });
});
