import { useMemo } from 'react';
import { PiBookOpen, PiCaretRight } from 'react-icons/pi';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { getWebDAVRowStatus } from '@/components/settings/integrations/cloudSyncStatus';
import type { Book } from '@/types/book';
import type { ResumeHint } from '@/services/sync/file/resume';
import { getProgressPercentage, selectResumeBook } from '../utils/libraryUtils';

export default function ContinueReading({
  books,
  hint,
  onOpen,
}: {
  books: Book[];
  hint: ResumeHint | null;
  onOpen: (book: Book) => Promise<boolean>;
}) {
  const _ = useTranslation();
  const webdav = useSettingsStore((s) => s.settings.webdav);
  const syncing = useFileSyncStore((s) => !!s.byKind.webdav?.isSyncing);
  const lastError = useFileSyncStore((s) => s.lastErrorByKind.webdav);
  const book = useMemo(() => selectResumeBook(books, hint), [books, hint]);
  if (!book) return null;
  const percent = getProgressPercentage(book);
  const status =
    webdav?.enabled &&
    webdav.syncProgress !== false &&
    getWebDAVRowStatus(_, {
      enabled: true,
      configured: !!(webdav.serverUrl && webdav.username),
      syncing,
      lastError,
      lastSyncedAt: webdav.lastSyncedAt,
    });
  return (
    <button
      type='button'
      onClick={() => void onOpen(book)}
      className='eink-bordered bg-base-200 hover:bg-base-300 text-base-content mx-3 mb-2 flex shrink-0 items-center gap-3 rounded-xl px-3 py-2 text-start sm:mx-5 sm:px-4'
    >
      <PiBookOpen className='size-6 shrink-0' aria-hidden='true' />
      <span className='min-w-0 flex-1'>
        <span className='flex items-baseline gap-2'>
          <span className='text-base-content/70 shrink-0 text-xs'>{_('Continue reading')}</span>
          <b className='truncate text-sm' dir='auto'>
            {book.title}
          </b>
        </span>
        <span className='text-base-content/70 mt-1 flex items-center gap-2 text-xs'>
          {book.lastChapter && (
            <span className='truncate' dir='auto'>
              {book.lastChapter}
            </span>
          )}
          {percent !== null && <span className='shrink-0'>{percent}%</span>}
          {status && <span className='ms-auto truncate'>{status}</span>}
        </span>
      </span>
      <PiCaretRight className='size-4 shrink-0 rtl:rotate-180' aria-hidden='true' />
    </button>
  );
}
