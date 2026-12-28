import clsx from 'clsx';
import dayjs from 'dayjs';
import React from 'react';
import { MdCloudSync } from 'react-icons/md';
import { v4 as uuidv4 } from 'uuid';
import { useEnv } from '@/context/EnvContext';
import { useTranslation, type TranslationFunc } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { eventDispatcher } from '@/utils/event';
import { formatSyncFailure } from '@/services/sync/file/syncResult';
import { FileSyncEngine } from '@/services/sync/file/engine';
import { syncFonts } from '@/services/sync/file/fonts';
import { FileSyncError } from '@/services/sync/file/provider';
import { createAppLocalStore } from '@/services/sync/file/appLocalStore';
import {
  createFileSyncProvider,
  type FileSyncBackendKind,
} from '@/services/sync/file/providerRegistry';
import type { KOSyncStrategy } from '@/types/settings';
import { BoxedList, SettingsRow, SettingsSelect, SettingsSwitchRow } from '../primitives';
import { recordLibraryPass, recordLibraryPassFailure } from '@/services/sync/file/runLibrarySync';

/** The settings fields the WebDAV sync controls read/write. */
export interface FileSyncFormSettings {
  enabled?: boolean;
  syncProgress?: boolean;
  syncNotes?: boolean;
  syncBooks?: boolean;
  syncFonts?: boolean;
  fullSync?: boolean;
  strategy?: KOSyncStrategy;
  deviceId?: string;
  lastSyncedAt?: number;
}

interface FileSyncFormProps {
  /** Which backend these controls drive (also keys the progress store + mutex). */
  kind: FileSyncBackendKind;
  /** This backend's settings slice. */
  stored: FileSyncFormSettings;
  /** Persist a patch into this backend's settings slice (must merge store-latest). */
  persist: (patch: Partial<FileSyncFormSettings>) => Promise<void>;
  /**
   * Disable the "Sync now" button — set when the connection needs attention
   * so a manual sync that would just fail isn't offered.
   */
  syncNowDisabled?: boolean;
  /** Optional trailing actions rendered inside the Sync card (Browse, Disconnect). */
  footer?: React.ReactNode;
}

/**
 * Translate a sync-time error into a user-facing string.
 */
const formatSyncError = (_: TranslationFunc, e: unknown): string => {
  if (e instanceof FileSyncError) {
    switch (e.code) {
      case 'AUTH_FAILED':
        return _('Authentication failed. Reconnect in Settings.');
      case 'NOT_FOUND':
        return _('Remote resource not found');
      case 'NETWORK':
        return _('Network error');
    }
    if (typeof e.status === 'number') {
      return _('Sync failed (status {{status}})', { status: e.status });
    }
  }
  return _('Sync failed.');
};

/**
 * The WebDAV sync controls: the four category toggles, the conflict strategy,
 * and a manual "Sync now" button with progress + result toast.
 */
const FileSyncForm: React.FC<FileSyncFormProps> = ({
  kind,
  stored,
  persist,
  syncNowDisabled = false,
  footer,
}) => {
  const _ = useTranslation();
  const { settings } = useSettingsStore();
  const { envConfig } = useEnv();

  const isSyncing = useFileSyncStore((s) => s.byKind[kind]?.isSyncing ?? false);
  const syncProgressLabel = useFileSyncStore((s) => s.byKind[kind]?.progressLabel ?? null);
  const syncProgressDetail = useFileSyncStore((s) => s.byKind[kind]?.progressDetail ?? null);
  const lastError = useFileSyncStore((s) => s.lastErrorByKind[kind]);
  const beginSync = useFileSyncStore((s) => s.beginSync);
  const updateProgress = useFileSyncStore((s) => s.updateProgress);
  const endSync = useFileSyncStore((s) => s.endSync);
  const setLastError = useFileSyncStore((s) => s.setLastError);

  const handleToggleSyncBooks = () => persist({ syncBooks: !(stored.syncBooks ?? false) });
  const handleToggleSyncProgress = () => persist({ syncProgress: !(stored.syncProgress ?? true) });
  const handleToggleSyncNotes = () => persist({ syncNotes: !(stored.syncNotes ?? true) });
  const handleToggleSyncFonts = () => persist({ syncFonts: !(stored.syncFonts ?? true) });
  const handleToggleFullSync = () => persist({ fullSync: !(stored.fullSync ?? false) });
  const handleStrategyChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    await persist({ strategy: e.target.value as KOSyncStrategy });
  };

  /**
   * Manual "Sync now" — reconcile the local library with the remote over a
   * bounded-concurrency pool. Incremental by default (only books whose local
   * copy differs from the shared index); "Full Sync" re-checks every book.
   */
  const handleSyncNow = async () => {
    if (syncNowDisabled) return;
    if (useFileSyncStore.getState().byKind[kind]?.isSyncing) return;
    if (!stored.enabled) return;

    const { libraryLoaded, library } = useLibraryStore.getState();
    const appService = await envConfig.getAppService();

    let currentLibrary = library ?? [];
    if (!libraryLoaded && appService) {
      currentLibrary = await appService.loadLibraryBooks();
      useLibraryStore.getState().setLibrary(currentLibrary);
    }

    const liveBookCount = currentLibrary.filter((b) => !b.deletedAt).length;

    let deviceId = stored.deviceId;
    if (!deviceId) {
      deviceId = uuidv4();
      await persist({ deviceId });
    }

    if (!beginSync(kind, _('Syncing {{n}} / {{total}}', { n: 0, total: liveBookCount }))) {
      return;
    }

    try {
      const provider = await createFileSyncProvider(kind, settings);
      if (!provider) {
        throw new FileSyncError('Sync backend is not available on this device', 'UNKNOWN');
      }
      const store = createAppLocalStore({ appService, settings, envConfig });
      const engine = new FileSyncEngine(provider, store);
      const strategy = stored.strategy === 'prompt' ? 'silent' : (stored.strategy ?? 'silent');
      // syncProgress / syncNotes are persisted here; the file engine does not
      // accept them yet, so U5 enforces them when it removes account sync.
      const result = await engine.syncLibrary(currentLibrary, {
        strategy,
        syncBooks: stored.syncBooks ?? false,
        fullSync: stored.fullSync ?? false,
        deviceId: deviceId as string,
        onProgress: ({ book, index, total, action }) => {
          const actionStr = action === 'downloading' ? _('Downloading') : _('Uploading');
          updateProgress(
            kind,
            _('{{action}} {{n}} / {{total}}', { action: actionStr, n: index + 1, total }),
            book.title || book.hash.slice(0, 8),
          );
        },
      });

      recordLibraryPass(kind, result);
      if (stored.syncFonts !== false) {
        await syncFonts(envConfig, provider, strategy).catch((e) =>
          console.warn('[cloudSync] font sync failed', kind, e),
        );
      }
      const failure = formatSyncFailure(result, _);
      setLastError(kind, failure);
      if (!failure) {
        await persist({ lastSyncedAt: Date.now() });
        eventDispatcher.dispatch('toast', {
          type: 'info',
          message: _('{{count}} book(s) synced', { count: result.booksSynced }),
        });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setLastError(kind, message);
      recordLibraryPassFailure(kind, message);
      eventDispatcher.dispatch('toast', { type: 'error', message: formatSyncError(_, e) });
    } finally {
      endSync(kind);
    }
  };

  const statusLabel = syncProgressLabel
    ? syncProgressLabel
    : lastError
      ? _('Sync failed')
      : stored.lastSyncedAt
        ? _('Synced {{time}}', { time: dayjs(stored.lastSyncedAt).fromNow() })
        : _('Never synced');

  return (
    <BoxedList title={_('Sync')}>
      <SettingsSwitchRow
        label={_('Upload Book Files')}
        description={_('Uploads book files to your WebDAV server')}
        checked={stored.syncBooks ?? false}
        onChange={handleToggleSyncBooks}
      />
      <SettingsSwitchRow
        label={_('Sync Reading Progress')}
        description={_('Sync reading position across your devices')}
        checked={stored.syncProgress ?? true}
        onChange={handleToggleSyncProgress}
      />
      <SettingsSwitchRow
        label={_('Sync Annotations & Bookmarks')}
        description={_('Sync highlights, notes and bookmarks')}
        checked={stored.syncNotes ?? true}
        onChange={handleToggleSyncNotes}
      />
      <SettingsSwitchRow
        label={_('Sync Custom Fonts')}
        description={_('Sync custom font files with this server')}
        checked={stored.syncFonts ?? true}
        onChange={handleToggleSyncFonts}
      />
      <SettingsSwitchRow
        label={_('Full Sync')}
        description={_('Re-check every book instead of only changed ones')}
        checked={stored.fullSync ?? false}
        onChange={handleToggleFullSync}
      />
      <SettingsRow label={_('Sync Strategy')}>
        <SettingsSelect
          value={stored.strategy ?? 'silent'}
          onChange={handleStrategyChange}
          ariaLabel={_('Sync Strategy')}
          options={[
            { value: 'silent', label: _('Send and receive') },
            { value: 'send', label: _('Send only') },
            { value: 'receive', label: _('Receive only') },
          ]}
        />
      </SettingsRow>
      <SettingsRow
        label={statusLabel}
        description={
          syncProgressDetail ? (
            <span className='line-clamp-1'>{syncProgressDetail}</span>
          ) : lastError ? (
            <span className='line-clamp-1'>{lastError}</span>
          ) : undefined
        }
      >
        <button
          type='button'
          onClick={handleSyncNow}
          disabled={isSyncing || syncNowDisabled}
          className={clsx(
            'btn btn-ghost btn-sm h-8 min-h-8 gap-1 px-2',
            (isSyncing || syncNowDisabled) && 'opacity-60',
          )}
          title={_('Sync now')}
          aria-label={_('Sync now')}
        >
          {isSyncing ? (
            <span className='loading loading-spinner loading-xs' />
          ) : (
            <MdCloudSync className='h-4 w-4' />
          )}
          {_('Sync now')}
        </button>
      </SettingsRow>
      {footer && (
        <div className='flex flex-wrap items-center justify-end gap-2 pe-4 py-3'>{footer}</div>
      )}
    </BoxedList>
  );
};

export default FileSyncForm;
