import { useEffect } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useBookDataStore } from '@/store/bookDataStore';
import { eventDispatcher } from '@/utils/event';
import { isFeedBook } from '@/services/rss/feedBookUrl';
import { showFeedUpdate } from '../utils/feedUpdate';

/**
 * Local reader-open bookkeeping that used to live beside the Readest Cloud
 * progress sync: refresh a feed's articles on open, and flush pending local
 * progress saves when the reader closes or the manual Sync action fires.
 *
 * All remote progress/notes sync now goes exclusively through `useFileSync`
 * (WebDAV). Local progress saving itself is handled by `useProgressAutoSave`.
 */
export const useProgressSync = (bookKey: string) => {
  const { envConfig } = useEnv();
  const getBookData = useBookDataStore((s) => s.getBookData);

  // Feed books pick up newly published articles when reopened.
  useEffect(() => {
    const book = getBookData(bookKey)?.book;
    if (!book || !isFeedBook(book)) return;
    void showFeedUpdate(envConfig, bookKey);
  }, [bookKey, envConfig, getBookData]);

  // Book close / manual Sync: make sure the auto-save's pending write lands
  // before the reader tears down.
  useEffect(() => {
    const handler = async (event: CustomEvent) => {
      if (event.detail?.bookKey && event.detail.bookKey !== bookKey) return;
      await eventDispatcher.dispatch('flush-progress-save', { bookKey });
    };
    eventDispatcher.on('sync-book-progress', handler);
    return () => {
      eventDispatcher.off('sync-book-progress', handler);
    };
  }, [bookKey]);
};
