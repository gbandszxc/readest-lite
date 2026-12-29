import type { Book } from '@/types/book';

// Old library indexes can contain fileless remote entries. Hide them without
// deleting the user's library records or previously downloaded files.
export const isLegacyStream = (book: { format: string; url?: string }): boolean =>
  ['ABS', 'OPDSAUDIO'].includes(book.format) || !!book.url?.startsWith('pse://');

export const isAudiobook = (book: Pick<Book, 'format'>): boolean => book.format === 'M4B';

export const canPairAudiobook = (
  bookData:
    | {
        book?: Pick<Book, 'format'> | null;
        docFormat?: Book['format'];
        bookDoc?: { rendition?: { layout?: string }; toc?: unknown[] } | null;
      }
    | null
    | undefined,
): boolean =>
  (bookData?.docFormat ?? bookData?.book?.format) === 'EPUB' &&
  bookData?.bookDoc?.rendition?.layout !== 'pre-paginated' &&
  !!bookData?.bookDoc?.toc?.length;
export interface LibraryOpenSplit {
  /** Set when the whole selection was a single audiobook: open it in the player instead. */
  audiobookHash: string | null;
  /** Remaining ids to open in the reader (audiobook ids filtered out). */
  readerIds: string[];
  /** True when a multi-id open dropped one or more audiobooks. */
  droppedAudiobooks: boolean;
}

/**
 * Splits a library "open these books" request by format: a lone audiobook
 * routes straight to the player, and a mixed multi-open drops audiobooks
 * from the reader ids (the caller toasts when droppedAudiobooks is true).
 * Shared by the library's tap, multi-select, and last-session-restore open
 * paths so the routing rule lives in exactly one place.
 */
export const splitLibraryOpenIds = (
  ids: string[],
  lookup: (hash: string) => Pick<Book, 'format' | 'metadata'> | undefined,
): LibraryOpenSplit => {
  if (ids.length === 1) {
    const book = lookup(ids[0]!);
    if (book && isAudiobook(book)) {
      return { audiobookHash: ids[0]!, readerIds: [], droppedAudiobooks: false };
    }
    return { audiobookHash: null, readerIds: ids, droppedAudiobooks: false };
  }
  const readerIds = ids.filter((id) => {
    const book = lookup(id);
    return !book || !isAudiobook(book);
  });
  return { audiobookHash: null, readerIds, droppedAudiobooks: readerIds.length < ids.length };
};
