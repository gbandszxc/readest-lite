import { useMemo, useSyncExternalStore } from 'react';
import { useEnv } from '@/context/EnvContext';
import { getFlowConnectors } from '@/services/sync/dataFlow/connectors';
import { readFlowState, subscribeFlowState } from '@/services/sync/dataFlow/log';
import { useABSServerStore } from '@/store/absServerStore';
import { useCustomOPDSStore } from '@/store/customOPDSStore';
import { useSettingsStore } from '@/store/settingsStore';

export const useFlowConnectors = () => {
  const { envConfig } = useEnv();
  const { settings } = useSettingsStore();
  const absServers = useABSServerStore((s) => s.servers);
  const opdsCatalogs = useCustomOPDSStore((s) => s.catalogs);
  return useMemo(
    () =>
      getFlowConnectors({
        settings,
        signedIn: false,
        // The UI no longer gates sync behind an account plan (U5 removes the
        // paywall from the service gate); pass an entitled plan so an enabled
        // WebDAV server is reported instead of dropped as paused.
        plan: 'pro',
        envConfig,
        absServers,
        opdsCatalogs,
      }).filter((connector) => connector.id === 'webdav'),
    [settings, envConfig, absServers, opdsCatalogs],
  );
};

export const useFlowState = () =>
  useSyncExternalStore(subscribeFlowState, readFlowState, readFlowState);
