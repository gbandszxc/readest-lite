// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { getBookContextMenuItemIds } from '@/app/library/utils/libraryUtils';
import { Book } from '@/types/book';

const createBook = (overrides: Partial<Book> = {}): Book => ({
  hash: 'hash-1',
  format: 'EPUB',
  title: 'Test Book',
  author: 'Test Author',
  createdAt: 0,
  updatedAt: 0,
  ...overrides,
});

describe('getBookContextMenuItemIds', () => {
  it('returns a deterministic order for a local downloaded book', () => {
    const book = createBook({ downloadedAt: 1 });
    expect(getBookContextMenuItemIds(book)).toEqual([
      'select',
      'group',
      'markFinished',
      'markAbandoned',
      'showDetails',
      'showInFinder',
      'searchGoodreads',
      'delete',
    ]);
    expect(getBookContextMenuItemIds(book)).not.toEqual(
      expect.arrayContaining(['download', 'upload', 'share']),
    );
  });

  it('offers an offline download for Audiobookshelf audiobooks and ebooks (#6256)', () => {
    const audiobook = createBook({ format: 'ABS', filePath: 'abs://srv/item' });
    const ebook = createBook({
      format: 'ABS',
      filePath: 'abs://srv/item',
      metadata: { absMediaType: 'ebook' } as never,
    });
    expect(getBookContextMenuItemIds(audiobook, { absOffline: true })).toContain('offlineDownload');
    expect(getBookContextMenuItemIds(ebook, { absOffline: true })).toContain('offlineDownload');
    expect(getBookContextMenuItemIds(audiobook)).not.toContain('offlineDownload');

    const downloaded = { ...audiobook, absDownloadedAt: 1 };
    const ids = getBookContextMenuItemIds(downloaded, { absOffline: true });
    expect(ids).toContain('offlineRemove');
    expect(ids).not.toContain('offlineDownload');
  });

  it('never offers an offline download for podcasts or regular books', () => {
    const podcast = createBook({
      format: 'ABS',
      filePath: 'abs://srv/item',
      metadata: { absMediaType: 'podcast' } as never,
    });
    const podcastWithoutMirror = createBook({
      format: 'ABS',
      filePath: 'abs://srv/item',
      absMediaType: 'podcast',
    });
    const offlineIds = ['offlineDownload', 'offlineRemove'];
    for (const book of [podcast, podcastWithoutMirror, createBook({ downloadedAt: 1 })]) {
      const ids = getBookContextMenuItemIds(book, { absOffline: true });
      expect(ids.filter((id) => offlineIds.includes(id))).toEqual([]);
    }
  });

  it('offers sendNearby for a local book only when LocalSend is enabled', () => {
    const local = createBook({ downloadedAt: 1 });
    expect(getBookContextMenuItemIds(local, { localSend: true })).toContain('sendNearby');
    expect(getBookContextMenuItemIds(local)).not.toContain('sendNearby');
    const cloudOnly = createBook({ uploadedAt: 1 });
    expect(getBookContextMenuItemIds(cloudOnly, { localSend: true })).not.toContain('sendNearby');
  });

  it('shows markUnread + markAbandoned + clearStatus for a finished book', () => {
    const book = createBook({ downloadedAt: 1, readingStatus: 'finished' });
    expect(getBookContextMenuItemIds(book)).toEqual([
      'select',
      'group',
      'markUnread',
      'markAbandoned',
      'clearStatus',
      'showDetails',
      'showInFinder',
      'searchGoodreads',
      'delete',
    ]);
  });

  it('shows "Mark as Finished" + "Clear Status" for an unread book', () => {
    const book = createBook({ downloadedAt: 1, readingStatus: 'unread' });
    expect(getBookContextMenuItemIds(book)).toEqual([
      'select',
      'group',
      'markFinished',
      'markAbandoned',
      'clearStatus',
      'showDetails',
      'showInFinder',
      'searchGoodreads',
      'delete',
    ]);
  });

  it('hides markAbandoned but offers markFinished + clearStatus for an abandoned book', () => {
    const book = createBook({ downloadedAt: 1, readingStatus: 'abandoned' });
    expect(getBookContextMenuItemIds(book)).toEqual([
      'select',
      'group',
      'markFinished',
      'clearStatus',
      'showDetails',
      'showInFinder',
      'searchGoodreads',
      'delete',
    ]);
  });

  it('produces the same order on repeated calls and never duplicates an item (issue #4389)', () => {
    const book = createBook({ downloadedAt: 1, uploadedAt: 1, readingStatus: 'finished' });
    const first = getBookContextMenuItemIds(book);
    const second = getBookContextMenuItemIds(book);
    expect(second).toEqual(first);
    expect(new Set(first).size).toBe(first.length);
  });
});
