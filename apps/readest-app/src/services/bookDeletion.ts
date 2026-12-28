import type { DeleteAction, FileSystem } from '@/types/system';
import type { Book } from '@/types/book';
import { getCoverFilename, getDir } from '@/utils/book';
import { resolveBookContentSource } from './bookContent';
import { getAbsOfflineDir } from '@/utils/audiobook';
import { getBookTranslationsDir } from '@/services/translators/bookSync';

/**
 * Local deletion of a book's managed copy, sidecar files and caches. Matching
 * the old cloudService contract: 'local' clears downloadedAt and leaves the
 * tombstone to the caller, 'both' tombstones too, 'purge' erases the whole
 * Books/<hash>/ folder and caches, and 'cloud' is a no-op (WebDAV deletion
 * propagates via the library tombstone and GC pass).
 */
export async function deleteLocalBook(
  fs: FileSystem,
  book: Book,
  deleteAction: DeleteAction,
): Promise<void> {
  if (deleteAction === 'cloud') return;

  // Purge removes the whole folder below. For other deletions, remove only
  // Readest's copy, never the user's original file opened in place.
  const source = deleteAction === 'purge' ? null : await resolveBookContentSource(fs, book);
  if (source?.kind === 'managed' && (await fs.exists(source.path, source.base))) {
    await fs.removeFile(source.path, source.base);
  }

  // Purge erases the entire app-generated Books/<hash>/ directory — the
  // managed book file, cover.png, and config.json/nav.json that the other
  // delete actions leave behind. In-place books keep their external source
  // file untouched; this only clears Readest's own sidecar dir.
  if (deleteAction === 'purge') {
    const dir = getDir(book);
    if (await fs.exists(dir, 'Books')) {
      await fs.removeDir(dir, 'Books', true);
    }
    // Per-book TTS audio cache + synced translation batches.
    for (const cacheDir of [`tts-cache/${book.hash}`, getBookTranslationsDir(book.hash)]) {
      if (await fs.exists(cacheDir, 'Cache')) {
        await fs.removeDir(cacheDir, 'Cache', true);
      }
    }
    await fs.removeDir(`book-cache/${book.hash}`, 'Cache', true).catch(() => {});
  }

  // The web shelf's scaled cover goes with the cover.
  if (deleteAction === 'both' || deleteAction === 'purge') {
    await fs.removeDir(`cover-thumbnails/${book.hash}`, 'Cache', true).catch(() => {});
  }

  // An offline Audiobookshelf download keeps its tracks beside the book.
  if (book.format === 'ABS' && deleteAction !== 'purge') {
    const offlineDir = getAbsOfflineDir(book.hash);
    if (await fs.exists(offlineDir, 'Books')) {
      await fs.removeDir(offlineDir, 'Books', true);
    }
  }
  book.absDownloadedAt = null;

  if (deleteAction === 'both' && (await fs.exists(getCoverFilename(book), 'Books'))) {
    await fs.removeFile(getCoverFilename(book), 'Books');
  }
  if (deleteAction === 'local' || deleteAction === 'purge') {
    book.downloadedAt = null;
  } else {
    book.deletedAt = Date.now();
    book.downloadedAt = null;
    book.coverDownloadedAt = null;
  }
}
