import type { SystemSettings } from '@/types/settings';
import type { EnvConfigType } from '@/services/environment';
import type { CloudSyncProviderKind } from '@/services/sync/cloudSyncProvider';
import { settingsKeyForBackend, withConnectionForgotten } from '@/services/sync/cloudSyncProvider';
import { useSettingsStore } from '@/store/settingsStore';
import { broadcastGlobalSettings } from '@/utils/settingsSync';

/**
 * Turn the WebDAV sync provider on or off, leaving its saved connection
 * untouched so re-enabling needs no re-entry.
 *
 * Switching it ON (off -> on edge only) stamps `providerSelectedAt`, and on the
 * FIRST activation on this device also turns `syncBooks` on: checking the
 * provider for the first time means "mirror my library here". A LATER
 * reactivation leaves the sub-toggles alone. Disconnect writes only
 * `enabled: false`, and `buildWebDAVConnectSettings` preserves the sub-toggles
 * precisely so a reconnect is not a reset — force-flipping `syncBooks` back on
 * here silently discarded a deliberate Upload Book Files opt-out every time a
 * user reconnected (#6010).
 */
export const withCloudProviderEnabled = (
  settings: SystemSettings,
  kind: CloudSyncProviderKind,
  enabled: boolean,
): SystemSettings => {
  const key = settingsKeyForBackend(kind);
  const slice = settings[key];
  const activating = enabled && !slice?.enabled;
  // Read before the write below re-stamps it: the stamp is what tells a
  // reconnect apart from a first-ever activation on this device.
  const firstActivation = activating && !slice?.providerSelectedAt;
  return {
    ...settings,
    [key]: {
      ...slice,
      enabled,
      ...(activating
        ? { ...(firstActivation ? { syncBooks: true } : {}), providerSelectedAt: Date.now() }
        : {}),
    },
  };
};

/**
 * Load the live settings, apply `apply`, then hydrate the store, persist, and
 * broadcast. Shared by the writers below so a WebDAV selection always
 * (a) persists, (b) hydrates the settings store even on routes where it was
 * never loaded, and (c) broadcasts to other windows — a stale reader window
 * would otherwise clobber the change on its next whole-file save.
 */
const persistWebDAVSelection = async (
  envConfig: EnvConfigType,
  apply: (settings: SystemSettings) => SystemSettings,
  forgottenConnection?: 'webdav',
): Promise<SystemSettings> => {
  const store = useSettingsStore.getState();
  const appService = await envConfig.getAppService();
  const current = store.settings?.version ? store.settings : await appService.loadSettings();
  const next = apply(current);
  store.setSettings(next);
  await appService.saveSettings(next);
  void broadcastGlobalSettings(next, { includeCloudSyncProviders: true, forgottenConnection });
  return next;
};

/**
 * The single write path for switching WebDAV sync on or off. Every surface
 * routes through here. `mutate` runs BEFORE the toggle so connect flows can
 * apply credentials without pre-setting `enabled` (which would suppress the
 * activation side effects).
 */
export const persistCloudProviderEnabled = async (
  envConfig: EnvConfigType,
  kind: CloudSyncProviderKind,
  enabled: boolean,
  mutate: (settings: SystemSettings) => SystemSettings = (s) => s,
): Promise<SystemSettings> =>
  persistWebDAVSelection(envConfig, (current) =>
    withCloudProviderEnabled(mutate(current), kind, enabled),
  );

/**
 * Forget the WebDAV server address and login (#7799), persist, and tell other
 * windows. Disconnect keeps them so a reconnect is one click; this is the way
 * to remove them. Files on the server are untouched.
 */
export const forgetCloudProviderConnection = async (
  envConfig: EnvConfigType,
  kind: 'webdav',
): Promise<SystemSettings> =>
  persistWebDAVSelection(envConfig, (s) => withConnectionForgotten(s, kind), kind);
