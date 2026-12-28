import { useMemo } from 'react';
import { useSettingsStore } from '@/store/settingsStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { useTranslation } from '@/hooks/useTranslation';
import { formatSyncTimeFromNow } from '@/utils/time';
import { cloudProviderDisplayName } from '@/services/sync/cloudSyncProvider';
import { getReadyFileSyncBackends } from '@/services/sync/file/runLibrarySync';
import type { FileSyncBackendKind } from '@/services/sync/file/providerRegistry';

/** One enabled provider's health, for a per-provider breakdown. */
export interface CloudSyncProviderStatus {
  kind: FileSyncBackendKind;
  /** Product name — deliberately untranslated. */
  name: string;
  /** Newest successful sync for this provider, or 0 when it never synced. */
  lastSyncedAt: number;
  syncing: boolean;
  failed: boolean;
}

export interface CloudSyncStatus {
  /** Providers that can ACTUALLY sync right now. */
  providers: CloudSyncProviderStatus[];
  /** True while any provider is mid-run. */
  syncing: boolean;
  /** True when a provider's last run ended in a terminal error. */
  failed: boolean;
  /** Newest successful sync across every enabled provider, or 0. */
  lastSyncedAt: number;
  /** Kept for API compatibility; account sign-in is gone so this is always false. */
  needsSignIn: boolean;
  /** Ready-to-render status line for a menu row. */
  label: string;
}

/** Sync health across WebDAV, the only remote sync channel. */
export const useCloudSyncStatus = (_nativeLastSyncedAt = 0, _bookKey?: string): CloudSyncStatus => {
  const _ = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const fileSyncByKind = useFileSyncStore((state) => state.byKind);
  const fileSyncLastError = useFileSyncStore((state) => state.lastErrorByKind);

  return useMemo(() => {
    const backends = getReadyFileSyncBackends(settings);
    const providers: CloudSyncProviderStatus[] = backends.map((kind) => ({
      kind,
      name: cloudProviderDisplayName(kind),
      lastSyncedAt: settings.webdav?.lastSyncedAt ?? 0,
      syncing: !!fileSyncByKind[kind]?.isSyncing,
      failed: !!fileSyncLastError[kind],
    }));

    const syncing = providers.some((p) => p.syncing);
    const failed = providers.some((p) => p.failed);
    const lastSyncedAt = Math.max(0, ...providers.map((p) => p.lastSyncedAt));

    const label = syncing
      ? _('Syncing…')
      : failed
        ? _('Sync failed')
        : lastSyncedAt
          ? _('Synced {{time}}', { time: formatSyncTimeFromNow(lastSyncedAt) })
          : _('Never synced');

    return { providers, syncing, failed, lastSyncedAt, needsSignIn: false, label };
  }, [_, settings, fileSyncByKind, fileSyncLastError]);
};

export default useCloudSyncStatus;
