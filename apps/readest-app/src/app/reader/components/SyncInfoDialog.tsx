import React from 'react';
import Dialog from '@/components/Dialog';
import { useTranslation } from '@/hooks/useTranslation';
import { BookMetadata } from '@/libs/document';
import { useSettingsStore } from '@/store/settingsStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import { eventDispatcher } from '@/utils/event';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { formatLocaleDateTime, getMetadataHashInfo } from '@/utils/book';
import { clampSyncTimeForDisplay } from '@/utils/time';

interface SyncInfoDialogProps {
  isOpen: boolean;
  bookKey?: string;
  metadata: BookMetadata | null | undefined;
  storedMetaHash?: string;
  nativeLastSyncedAt?: number;
  onClose: () => void;
}

const Row: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className='flex flex-col gap-1'>
    <span className='text-base-content/60 text-sm uppercase tracking-wide sm:text-xs'>{label}</span>
    <div className='bg-base-200 text-base-content/90 break-all rounded-md p-2 font-mono text-sm sm:text-xs'>
      {value}
    </div>
  </div>
);

const SyncInfoDialog: React.FC<SyncInfoDialogProps> = ({
  isOpen,
  bookKey,
  metadata,
  storedMetaHash,
  onClose,
}) => {
  const _ = useTranslation();
  const history = useBookDataStore((s) =>
    bookKey ? s.getConfig(bookKey)?.positionHistory : undefined,
  );
  const restore = async (location: string) => {
    if (!bookKey) return;
    const view = useReaderStore.getState().getView(bookKey);
    if (!view) return;
    try {
      await view.goTo(location);
      onClose();
    } catch {
      void eventDispatcher.dispatch('toast', {
        type: 'error',
        message: _('Could not restore reading position'),
      });
    }
  };
  const webdav = useSettingsStore((s) => s.settings.webdav);
  const syncing = useFileSyncStore((s) => s.byKind.webdav?.isSyncing ?? false);
  const failed = useFileSyncStore((s) => !!s.lastErrorByKind.webdav);
  const info = metadata ? getMetadataHashInfo(metadata) : undefined;
  const displayHash = storedMetaHash || info?.metaHash || '';
  const placeholder = _('(none)');
  const webdavStatus = syncing
    ? _('Syncing…')
    : failed
      ? _('Sync failed')
      : webdav?.lastSyncedAt
        ? formatLocaleDateTime(clampSyncTimeForDisplay(webdav.lastSyncedAt))
        : _('Never synced');

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      snapHeight={0.7}
      title={_('Sync Info')}
      boxClassName='sm:min-w-[520px]! sm:h-auto'
    >
      {isOpen && (
        <div className='mb-4 mt-0 flex flex-col gap-3 p-2 sm:p-4'>
          {!!history?.length && (
            <section>
              <h3 className='mb-1 text-sm font-medium'>{_('Recent reading positions')}</h3>
              <div className='eink-bordered bg-base-200 divide-base-300 divide-y rounded-lg'>
                {history.map(({ location, at, progress, chapter }) => (
                  <button
                    type='button'
                    key={location}
                    onClick={() => void restore(location)}
                    className='hover:bg-base-300 flex w-full items-center gap-2 p-2 text-start text-sm'
                  >
                    <span className='min-w-0 flex-1'>
                      {chapter && <span className='block truncate'>{chapter}</span>}
                      {formatLocaleDateTime(at)}
                      {!!progress?.[1] &&
                        ' · ' + Math.round((100 * progress[0]) / progress[1]) + '%'}
                    </span>
                    <span className='text-primary'>{_('Restore position')}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          <Row label={_('Book Fingerprint')} value={displayHash || placeholder} />
          <Row label={_('Title')} value={info?.title || placeholder} />
          <Row
            label={_('Author')}
            value={info && info.authors.length > 0 ? info.authors.join(', ') : placeholder}
          />
          <Row
            label={_('Identifiers')}
            value={info && info.identifiers.length > 0 ? info.identifiers.join(', ') : placeholder}
          />
          <Row label={_('Last Synced')} value={webdavStatus} />
        </div>
      )}
    </Dialog>
  );
};

export default SyncInfoDialog;
