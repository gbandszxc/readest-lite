import { withReadingStatus } from '@/app/library/utils/libraryUtils';
import { useLibraryStore } from '@/store/libraryStore';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';

const PERSIST_THROTTLE_MS = 15000;

/**
 * A book saved at its end is finished, not paused. Resuming there puts the
 * clock past the last track, the session ends the instant it starts, and
 * PlayerView#onGoBack bounces the route straight back out -- so a finished
 * audiobook could never be played again. Replay from the start instead.
 */
export const readLocalPosition = (book: Book, duration: number): number => {
  const position = book.progress?.[0] ?? 0;
  if (position <= 0) return 0;
  const end = book.progress?.[1] || duration;
  return end > 0 && position >= end - 1 ? 0 : position;
};

export const recordDuration = (
  appService: AppService,
  bookHash: string,
  duration: number,
): void => {
  const { library, setLibrary } = useLibraryStore.getState();
  const idx = library.findIndex((b) => b.hash === bookHash);
  if (idx === -1 || library[idx]!.duration === duration) return;
  const newLibrary = library.slice();
  newLibrary[idx] = { ...library[idx]!, duration };
  setLibrary(newLibrary);
  Promise.resolve(appService.saveLibraryBooks(newLibrary)).catch(console.warn);
};

export const makeProgressSaver = (appService: AppService, bookHash: string, duration: number) => {
  let lastPersistAt = 0;
  return (positionSec: number, force: boolean, ended = false): void => {
    const { library, setLibrary } = useLibraryStore.getState();
    const idx = library.findIndex((b) => b.hash === bookHash);
    if (idx === -1) return;
    const now = Date.now();
    const progress: [number, number] = [Math.round(positionSec), Math.round(duration)];
    // Bump updatedAt so Date Read sorting reflects listening activity, the
    // same way the reader's progress saves do for regular books.
    const newLibrary = library.slice();
    const updated: Book = { ...library[idx]!, progress, updatedAt: now };
    // Played to the end: finished, as an ebook is at 100% (#9435). Never told
    // from the position: the duration can be an estimate, and the native clock
    // runs on while the app sleeps.
    const finished = ended && updated.readingStatus !== 'finished';
    newLibrary[idx] = finished ? withReadingStatus(updated, 'finished') : updated;
    setLibrary(newLibrary);

    if (force || now - lastPersistAt >= PERSIST_THROTTLE_MS) {
      lastPersistAt = now;
      Promise.resolve(appService.saveLibraryBooks(newLibrary)).catch(console.warn);
    }
  };
};
