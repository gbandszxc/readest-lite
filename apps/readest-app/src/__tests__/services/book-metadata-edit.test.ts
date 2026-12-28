// @vitest-environment node
import { describe, test, expect, beforeEach, vi } from 'vitest';

vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: () => false,
  isWebAppPlatform: () => false,
}));

import { buildFeedBookUrl } from '@/services/rss/feedBookUrl';
import { saveBookMetadataEdit } from '@/services/bookMetadataEdit';
import { useLibraryStore } from '@/store/libraryStore';
import { useBookDataStore } from '@/store/bookDataStore';
import type { Book } from '@/types/book';
import type { BookMetadata } from '@/libs/document';
import type { EnvConfigType } from '@/services/environment';
import type { AppService } from '@/types/system';

const makeBook = (overrides: Partial<Book> = {}): Book => ({
  hash: 'h1',
  format: 'EPUB',
  title: 'Old Title',
  author: 'Author',
  tags: ['obsidian-pending'],
  createdAt: 1,
  updatedAt: 2,
  ...overrides,
});

const metadata: BookMetadata = { title: 'New Title', author: 'Author', language: 'en' };

describe('saveBookMetadataEdit (#6584)', () => {
  let appService: Partial<AppService>;
  let envConfig: EnvConfigType;

  beforeEach(() => {
    appService = {
      saveLibraryBooks: vi.fn().mockResolvedValue(undefined),
      updateCoverImage: vi.fn().mockResolvedValue(undefined),
      computeCoverHash: vi.fn().mockResolvedValue(null),
    };
    envConfig = { getAppService: vi.fn().mockResolvedValue(appService as AppService) };
    useLibraryStore.getState().setLibrary([makeBook()]);
    useBookDataStore.setState({ booksData: {} });
  });

  test('refreshes an offline feed cover locally and clears its download marker (#9096)', async () => {
    const feed = makeBook({
      url: buildFeedBookUrl('https://librivox.org/rss/latest_releases'),
      uploadedAt: null,
      coverHash: 'previous',
      coverDownloadedAt: 1,
    });
    useLibraryStore.getState().setLibrary([feed]);
    appService.computeCoverHash = vi.fn(async () => 'custom');

    await saveBookMetadataEdit(
      envConfig,
      feed,
      { ...metadata, coverImageBlobUrl: 'blob:cover' },
      [],
      false,
    );

    expect(appService.updateCoverImage).toHaveBeenCalledWith(feed, 'blob:cover', undefined);
    expect(useLibraryStore.getState().library[0]).toMatchObject({
      coverHash: 'custom',
      coverUpdatedAt: expect.any(Number),
      coverDownloadedAt: null,
      uploadedAt: null,
    });
  });

  test('bumps the cover stamp when the picked cover differs from the local hash', async () => {
    const book = makeBook({ coverHash: 'old' });
    useLibraryStore.getState().setLibrary([book]);
    appService.computeCoverHash = vi.fn(async () => 'new');

    await saveBookMetadataEdit(
      envConfig,
      book,
      { ...metadata, coverImageBlobUrl: 'blob:cover' },
      [],
      false,
    );

    expect(useLibraryStore.getState().library[0]).toMatchObject({
      coverHash: 'new',
      coverUpdatedAt: expect.any(Number),
    });
  });

  test('keeps the old cover hash when the cover change yields no hash', async () => {
    const book = makeBook({ coverHash: 'old' });
    useLibraryStore.getState().setLibrary([book]);
    appService.computeCoverHash = vi.fn(async () => null);

    await saveBookMetadataEdit(
      envConfig,
      book,
      { ...metadata, coverImageBlobUrl: 'blob:cover' },
      [],
      false,
    );

    const saved = useLibraryStore.getState().library[0]!;
    expect(saved.coverHash).toBe('old');
    expect(saved.coverUpdatedAt).toBeUndefined();
  });

  describe('progress saved while the cover is handled (#9130)', () => {
    const edit = () => ({ ...metadata, coverImageBlobUrl: 'blob:cover' });
    const turnPage = () =>
      useLibraryStore.getState().updateBookProgress('h1', [50, 100], 'reading');

    beforeEach(() => {
      const uploaded = makeBook({ uploadedAt: 1, coverHash: 'old', progress: [1, 100] });
      useLibraryStore.getState().setLibrary([uploaded]);
      useBookDataStore.setState({
        booksData: {
          h1: {
            id: 'h1',
            book: uploaded,
            file: null,
            config: null,
            bookDoc: null,
            isFixedLayout: false,
          },
        },
      });
      appService.computeCoverHash = vi.fn(async () => 'custom');
    });

    test.each([
      'updateCoverImage',
      'computeCoverHash',
    ] as const)('keeps progress saved during %s', async (step) => {
      if (step === 'updateCoverImage') {
        appService.updateCoverImage = vi.fn(async () => turnPage());
      } else {
        appService.computeCoverHash = vi.fn(async () => {
          turnPage();
          return 'custom';
        });
      }

      await saveBookMetadataEdit(envConfig, makeBook(), edit(), [], false);

      expect(useLibraryStore.getState().library[0]).toMatchObject({
        title: 'New Title',
        progress: [50, 100],
        readingStatus: 'reading',
        coverHash: 'custom',
        coverUpdatedAt: expect.any(Number),
      });
      expect(useBookDataStore.getState().getBookData('h1')!.book).toMatchObject({
        title: 'New Title',
        coverHash: 'custom',
      });
    });

    test('keeps the edit and the old cover hash when the cover update fails', async () => {
      appService.updateCoverImage = vi.fn().mockRejectedValue(new Error('disk full'));
      vi.spyOn(console, 'warn').mockImplementation(() => {});

      await saveBookMetadataEdit(envConfig, makeBook(), edit(), [], false);

      const saved = useLibraryStore.getState().library[0]!;
      expect(saved).toMatchObject({ title: 'New Title', coverHash: 'old' });
      expect(saved.coverUpdatedAt).toBeUndefined();
    });
  });

  test('persists the edited tags and metadata to the library', async () => {
    await saveBookMetadataEdit(envConfig, makeBook(), { ...metadata }, ['read'], false);

    const saved = useLibraryStore.getState().library[0]!;
    expect(saved.tags).toEqual(['read']);
    expect(saved.title).toBe('New Title');
    expect(appService.saveLibraryBooks).toHaveBeenCalledWith([saved]);
  });

  test('edits the library entry, not the stale snapshot the reader holds', async () => {
    useLibraryStore.getState().setLibrary([makeBook({ updatedAt: 500, readingStatus: 'reading' })]);

    await saveBookMetadataEdit(envConfig, makeBook(), { ...metadata }, [], false);

    const saved = useLibraryStore.getState().library[0]!;
    expect(saved.updatedAt).toBe(500);
    expect(saved.readingStatus).toBe('reading');
  });

  test('refreshes the book held by an open reader', async () => {
    useBookDataStore.setState({
      booksData: {
        h1: {
          id: 'h1',
          book: makeBook(),
          file: null,
          config: null,
          bookDoc: null,
          isFixedLayout: false,
        },
      },
    });

    await saveBookMetadataEdit(envConfig, makeBook(), { ...metadata }, ['read'], false);

    const readerBook = useBookDataStore.getState().getBookData('h1')!.book!;
    expect(readerBook.tags).toEqual(['read']);
    expect(readerBook.title).toBe('New Title');
  });
});
