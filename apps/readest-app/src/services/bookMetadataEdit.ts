import { Book } from '@/types/book';
import { BookMetadata } from '@/libs/document';
import { EnvConfigType, isWebAppPlatform } from '@/services/environment';
import { isFeedBook } from '@/services/rss/feedBookUrl';
import { useLibraryStore } from '@/store/libraryStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { getBookWithUpdatedMetadata } from '@/utils/book';

/**
 * Saves a Book Details metadata edit, from the library or from inside the
 * reader (#6584). The edit applies to the library's entry for the book, which
 * is fresher than the snapshot a reader took when it opened, and also
 * refreshes that snapshot so an open reader shows the edit.
 */
export const saveBookMetadataEdit = async (
  envConfig: EnvConfigType,
  book: Book,
  metadata: BookMetadata,
  tags: string[],
  isLoggedIn: boolean,
) => {
  const appService = await envConfig.getAppService();
  const { getBookByHash, updateBook } = useLibraryStore.getState();
  let coverHash: string | null = null;
  if (metadata.coverImageBlobUrl || metadata.coverImageUrl || metadata.coverImageFile) {
    try {
      await appService.updateCoverImage(
        book,
        metadata.coverImageBlobUrl || metadata.coverImageUrl,
        metadata.coverImageFile,
      );
      // Cover-change sync (issue #4544): recompute the cover's content hash.
      // If it actually changed, bump coverHash + coverUpdatedAt so peers
      // re-download it (the book row already syncs via metadataUpdatedAt).
      // computeCoverHash returns null for a '_blank' deletion — we skip the
      // bump there (cover deletion is intentionally not synced; peers keep
      // their cover until a new one is set).
      coverHash = await appService.computeCoverHash(book);
    } catch (error) {
      console.warn('Failed to update cover image:', error);
    }
  }

  // Read after the cover is written: the reader may have saved progress meanwhile.
  const current = getBookByHash(book.hash) ?? book;
  // Build a NEW book object instead of mutating `book` in place. <BookCover>
  // is memoized and compares fields off the book, so mutating the existing
  // object (which React holds as the previous snapshot) makes the comparator
  // see no change and the library cover only refreshes after a full reload.
  const updatedBook = getBookWithUpdatedMetadata(current, metadata, tags);
  void isLoggedIn;
  // The cover identity rides the row so WebDAV peers pull the new image. The
  // next library/file-sync pass pushes cover.png along with the config.
  const feed = isFeedBook(current);
  const coverChanged = !!coverHash && (feed || coverHash !== current.coverHash);
  if (coverChanged) {
    updatedBook.coverHash = coverHash;
    updatedBook.coverUpdatedAt = Date.now();
    if (feed) updatedBook.coverDownloadedAt = null;
  }
  if (isWebAppPlatform()) {
    // Clear HTTP cover image URL if cover is updated with a local file
    if (metadata.coverImageBlobUrl) {
      metadata.coverImageUrl = undefined;
    }
  } else {
    metadata.coverImageUrl = undefined;
  }
  metadata.coverImageBlobUrl = undefined;
  metadata.coverImageFile = undefined;

  const save = async (changes: Partial<Book>) => {
    await updateBook(envConfig, { ...(getBookByHash(book.hash) ?? book), ...changes });
    useBookDataStore.setState((state) => {
      const bookData = state.booksData[book.hash];
      if (!bookData?.book) return state;
      return {
        booksData: {
          ...state.booksData,
          [book.hash]: { ...bookData, book: { ...bookData.book, ...changes } },
        },
      };
    });
  };
  await save(updatedBook);
};
