import { useMemo, useSyncExternalStore } from 'react';
import { getFlowConnectors } from '@/services/sync/dataFlow/connectors';
import { readFlowState, subscribeFlowState } from '@/services/sync/dataFlow/log';
import { useSettingsStore } from '@/store/settingsStore';

export const useFlowConnectors = () => {
  const { settings } = useSettingsStore();
  return useMemo(() => getFlowConnectors(settings), [settings]);
};

export const useFlowState = () =>
  useSyncExternalStore(subscribeFlowState, readFlowState, readFlowState);
