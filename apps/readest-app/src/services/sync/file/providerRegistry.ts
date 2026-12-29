/**
 * Registry that maps a backend kind to a concrete {@link FileSyncProvider}.
 *
 * Sync is WebDAV-only: the kind union is kept so the file-sync engine, store
 * and UI stay backend-typed without naming the transport directly.
 */
import type { FileSyncProvider } from './provider';
import { withTransferLog } from './transferLog';
import { buildBasePath, SYNC_LIBRARY_FILE } from './layout';
import type { WebDAVSettings } from '@/types/settings';
import { createWebDAVProvider } from '@/services/sync/providers/webdav/WebDAVProvider';
import { checkConnection as checkWebDAVConnection } from '@/services/sync/providers/webdav/client';

export type FileSyncBackendKind = 'webdav';

/** Minimal settings the registry reads to build the WebDAV backend. */
export interface FileSyncBackendsSettings {
  webdav?: WebDAVSettings;
}

/**
 * One provider is memoised for the single backend and shared by every surface
 * (the reader's per-book sync, the library auto-sync, Sync now / pull to
 * refresh). The key mirrors the connection-relevant settings, so a config edit
 * rebuilds the provider only; stale cached state self-heals through the
 * provider's 404 eviction.
 */
const providerCache = new Map<
  FileSyncBackendKind,
  { key: string; provider: FileSyncProvider; logged: FileSyncProvider }
>();

const providerCacheKey = (settings: FileSyncBackendsSettings): string => {
  const w = settings.webdav;
  return JSON.stringify([
    w?.enabled,
    w?.serverUrl,
    w?.username,
    w?.password,
    w?.rootPath,
    w?.syncFolder,
  ]);
};

export const resetFileSyncProviderCache = (): void => {
  providerCache.clear();
};

/** Build the WebDAV provider for the registry kind, or `null` without config. */
export const createFileSyncProvider = async (
  kind: FileSyncBackendKind,
  settings: FileSyncBackendsSettings,
  parentTransferId?: string,
): Promise<FileSyncProvider | null> => {
  const cached = await getFileSyncProvider(kind, settings);
  if (!cached) return null;
  return parentTransferId
    ? withTransferLog(cached.provider, kind, parentTransferId)
    : cached.logged;
};

/**
 * Read-only reachability probe. HEAD resolves null for a missing library index,
 * which still proves the backend answered with a valid login; it throws otherwise.
 */
export const checkFileSyncBackend = async (
  kind: FileSyncBackendKind,
  settings: FileSyncBackendsSettings,
): Promise<boolean> => {
  const cached = await getFileSyncProvider(kind, settings);
  if (!cached) return false;
  const { provider } = cached;
  const index = await provider.head(`${buildBasePath(provider.rootPath)}/${SYNC_LIBRARY_FILE}`);
  // WebDAV answers 404 for a missing index and a missing root alike.
  if (!index && settings.webdav) {
    const { serverUrl, username, password } = settings.webdav;
    const root = await checkWebDAVConnection(
      { serverUrl, username, password },
      buildBasePath(provider.rootPath),
    );
    if (root.code === 'ROOT_NOT_FOUND') throw new Error('Root directory not found');
    return root.success;
  }
  return true;
};

const getFileSyncProvider = async (
  _kind: FileSyncBackendKind,
  settings: FileSyncBackendsSettings,
): Promise<{ key: string; provider: FileSyncProvider; logged: FileSyncProvider } | null> => {
  const key = providerCacheKey(settings);
  const cached = providerCache.get('webdav');
  if (cached?.key === key) return cached;
  const provider = settings.webdav ? createWebDAVProvider(settings.webdav) : null;
  if (!provider) return null;
  const entry = { key, provider, logged: withTransferLog(provider, 'webdav') };
  providerCache.set('webdav', entry);
  return entry;
};
