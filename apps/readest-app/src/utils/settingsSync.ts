import { mergeBookshelfStates } from '@/services/bookshelves/state';
import { emit, listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauriAppPlatform, isWebAppPlatform } from '@/services/environment';
import {
  withConnectionForgotten,
  type ForgettableConnection,
} from '@/services/sync/cloudSyncProvider';
import type { SystemSettings } from '@/types/settings';

/**
 * Cross-window settings sync.
 *
 * On desktop the app runs multiple windows (one library + one per open book),
 * and each keeps its own in-memory settings loaded once at window open. Settings
 * persist to a single shared `settings.json`, and every window writes the whole
 * object on save. A window that loaded before the user changed a setting
 * elsewhere would therefore write its stale value back the next time it saves.
 * Tabs of the web app are windows here too, with a BroadcastChannel in place of
 * Tauri's events.
 *
 * So every settings save tells the other windows, and each of them re-reads
 * `settings.json` and adopts it. The event itself carries no settings, so no
 * credentials ride window events. A window keeps its own copy of what belongs
 * to it alone (`WINDOW_LOCAL_FIELDS`, the sync cursors) and of the WebDAV sync
 * selection, which only a provider switch changes.
 */
export const SETTINGS_SYNC_EVENT = 'global-settings-window-sync';

let tabChannel: BroadcastChannel | undefined;
/** Reaches the other tabs of the web app; a tab's one channel never echoes to it. */
const getTabChannel = () => {
  if (!isWebAppPlatform() || typeof BroadcastChannel === 'undefined') return undefined;
  tabChannel ??= new BroadcastChannel(SETTINGS_SYNC_EVENT);
  return tabChannel;
};

/**
 * Minimal WebDAV selection payload. ONLY the enabled flag plus the selection
 * timestamp — never credentials (`webdav.password` must not ride window
 * events) and never `lastSyncedAt` (the file-sync engine writes it after every
 * push; if whole slices were broadcast, a reader window's routine cursor save
 * interleaving with a provider switch could win and silently flip the
 * selection back).
 */
export interface CloudSyncProviderFlags {
  webdav: { enabled: boolean; providerSelectedAt?: number };
}

export interface SettingsSyncPayload {
  /** The desktop window that persisted the change, so receivers ignore their own echo. */
  sourceLabel?: string;
  /**
   * Present only on provider-switch broadcasts, NOT on routine saves — so a
   * stale window's ordinary settings write can never carry stale flags that
   * revert someone else's switch.
   */
  cloudSyncProviders?: CloudSyncProviderFlags;
  /**
   * Set when this window forgot the WebDAV connection (#7799). Receivers
   * reset it too: a window still holding the old address and login would
   * otherwise see it as unpublished and upload it again.
   */
  forgottenConnection?: ForgettableConnection;
}

/**
 * What a window keeps from its own copy when it adopts another window's save:
 * the books open in it, its always-on-top state, and the sync cursors it
 * advances on its own.
 */
const WINDOW_LOCAL_FIELDS = [
  'lastOpenBooks',
  'screenBrightness',
  'alwaysOnTop',
] as const satisfies readonly (keyof SystemSettings)[];

/** `fromDisk` with `fields` taken from this window's copy. */
const keepLocal = <T extends object>(fromDisk: T, local: T, fields: readonly (keyof T)[]): T => {
  const kept = { ...fromDisk };
  for (const field of fields) kept[field] = local[field];
  return kept;
};

/**
 * Adopt the settings another window saved (`fromDisk`, this window's re-read
 * of `settings.json`), keeping what belongs to this window from `local`.
 */
export const mergeSyncedGlobalSettings = (
  local: SystemSettings,
  fromDisk: SystemSettings,
  payload: Pick<SettingsSyncPayload, 'cloudSyncProviders' | 'forgottenConnection'>,
): SystemSettings => {
  let merged = keepLocal(fromDisk, local, WINDOW_LOCAL_FIELDS);
  merged.readwise = keepLocal(fromDisk.readwise, local.readwise, ['lastSyncedAt']);
  merged.hardcover = keepLocal(fromDisk.hardcover, local.hardcover, ['lastSyncedAt']);
  merged.neodb = keepLocal(fromDisk.neodb, local.neodb, ['lastSyncedAt']);
  merged.anilist = keepLocal(fromDisk.anilist, local.anilist, ['lastSyncedAt']);
  merged.notion = keepLocal(fromDisk.notion, local.notion, ['lastSyncedAt']);
  // The WebDAV selection changes only with a provider switch (below).
  const providerFields = ['enabled', 'providerSelectedAt', 'lastSyncedAt'] as const;
  merged.webdav = keepLocal(fromDisk.webdav, local.webdav, providerFields);
  merged.bookshelves = mergeBookshelfStates(local.bookshelves, fromDisk.bookshelves);
  if (payload.cloudSyncProviders) {
    merged.webdav = { ...merged.webdav, ...payload.cloudSyncProviders.webdav };
  }
  if (payload.forgottenConnection === 'webdav') {
    merged = withConnectionForgotten(merged, 'webdav');
  }
  // Keep this window's objects where nothing changed: effects keyed on one
  // re-run on a new reference (a new customFonts list starts a cloud sync).
  const unchanged = (Object.keys(merged) as (keyof SystemSettings)[]).filter(
    (key) => JSON.stringify(merged[key]) === JSON.stringify(local[key]),
  );
  return keepLocal(merged, local, unchanged);
};

/**
 * Tell all other windows this window saved settings, so they re-read
 * `settings.json`. Fire-and-forget.
 */
export const broadcastGlobalSettings = async (
  settings: SystemSettings,
  opts: { includeCloudSyncProviders?: boolean; forgottenConnection?: ForgettableConnection } = {},
): Promise<void> => {
  const isTauri = isTauriAppPlatform();
  const tabs = isTauri ? undefined : getTabChannel();
  if (!isTauri && !tabs) return;
  try {
    const payload: SettingsSyncPayload = {
      sourceLabel: isTauri ? getCurrentWindow().label : undefined,
      forgottenConnection: opts.forgottenConnection,
    };
    if (opts.includeCloudSyncProviders) {
      payload.cloudSyncProviders = {
        webdav: {
          enabled: !!settings.webdav?.enabled,
          providerSelectedAt: settings.webdav?.providerSelectedAt,
        },
      };
    }
    if (tabs) tabs.postMessage(payload);
    else await emit(SETTINGS_SYNC_EVENT, payload);
  } catch (err) {
    console.warn('Failed to broadcast settings to other windows', err);
  }
};

/**
 * Subscribe to settings broadcasts from other windows. The callback is
 * invoked only for events emitted by a different window. Returns an unlisten
 * function.
 */
export const subscribeSettingsSync = async (
  onReceive: (payload: SettingsSyncPayload) => void,
): Promise<UnlistenFn> => {
  if (!isTauriAppPlatform()) {
    const tabs = getTabChannel();
    const onMessage = ({ data }: MessageEvent<SettingsSyncPayload>) => onReceive(data);
    tabs?.addEventListener('message', onMessage);
    return () => tabs?.removeEventListener('message', onMessage);
  }
  const currentLabel = getCurrentWindow().label;
  return listen<SettingsSyncPayload>(SETTINGS_SYNC_EVENT, ({ payload }) => {
    if (!payload || payload.sourceLabel === currentLabel) return;
    onReceive(payload);
  });
};
