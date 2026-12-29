import type { SyncStrategy, SystemSettings } from '@/types/settings';
import { checkFileSyncBackend } from '@/services/sync/file/providerRegistry';
import { canBackendRun } from '@/services/sync/file/runLibrarySync';
import {
  cloudProviderDisplayName,
  getActiveFileSyncBackends,
  settingsKeyForBackend,
} from '@/services/sync/cloudSyncProvider';
import { stubTranslation as _ } from '@/utils/misc';
import { recordConnectionCheck } from './log';
import type { ConnectionCheck, ConnectorId, FlowKind } from './types';

/**
 * One integration seen from Readest's reading data: what it brings in
 * (`sources`), what it takes out (`sinks`) and how to ask whether it answers.
 * This describes an integration, it doesn't run it: each keeps its own sync
 * path and reports through `recordFlow`.
 */
export interface FlowConnector {
  id: ConnectorId;
  /** Translation key. */
  title: string;
  sources: FlowKind[];
  sinks: FlowKind[];
  /** Must be read-only: it runs whenever the data flow page opens. */
  check: () => Promise<ConnectionCheck>;
}

const byStrategy = (strategy: SyncStrategy | undefined, kinds: FlowKind[]) => ({
  sources: strategy === 'send' ? [] : kinds,
  sinks: strategy === 'receive' ? [] : kinds,
});

const passes = (ok: boolean) => ({ ok, message: ok ? undefined : _('Server unreachable') });

export const getFlowConnectors = (settings: SystemSettings): FlowConnector[] => {
  const connectors: FlowConnector[] = [];
  for (const kind of getActiveFileSyncBackends(settings)) {
    const slice = settings[settingsKeyForBackend(kind)];
    const kinds: FlowKind[] = [
      ...((slice?.syncProgress ?? true) ? (['progress'] as const) : []),
      ...((slice?.syncNotes ?? true) ? (['notes'] as const) : []),
      ...((slice?.syncBooks ?? false) ? (['books'] as const) : []),
    ];
    connectors.push({
      id: kind,
      title: cloudProviderDisplayName(kind),
      ...byStrategy(slice?.strategy, kinds),
      check: async () =>
        canBackendRun(kind)
          ? passes(await checkFileSyncBackend(kind, settings))
          : { ok: false, message: _('Sign-in expired') },
    });
  }
  return connectors;
};

export const runConnectionCheck = async (connector: FlowConnector) => {
  try {
    recordConnectionCheck(connector.id, await connector.check());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    recordConnectionCheck(connector.id, { ok: false, message });
  }
};
