import type { EnvConfigType } from '@/services/environment';
import type { ABSServer } from '@/types/audiobookshelf';
import type { OPDSCatalog } from '@/types/opds';
import type { SyncStrategy, SystemSettings } from '@/types/settings';
import { AniListClient } from '@/services/anilist';
import { isTauriAppPlatform } from '@/services/environment';
import { createAbsClient } from '@/services/audiobookshelf/createClient';
import {
  createHardcoverTokenStore,
  HardcoverClient,
  HardcoverSyncMapStore,
  isHardcoverConnected,
} from '@/services/hardcover';
import { isLocalSendEnabled } from '@/services/localsend/devicePrefs';
import { NeoDBClient } from '@/services/neodb';
import { NotionClient } from '@/services/notion';
import { checkCatalogFeed } from '@/services/opds/feedChecker';
import { ReadwiseClient } from '@/services/readwise';
import { checkFileSyncBackend } from '@/services/sync/file/providerRegistry';
import { canBackendRun } from '@/services/sync/file/runLibrarySync';
import {
  cloudProviderDisplayName,
  getActiveFileSyncBackends,
  settingsKeyForBackend,
} from '@/services/sync/cloudSyncProvider';
import { useLocalSendStore } from '@/store/localsendStore';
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

export interface ConnectorContext {
  settings: SystemSettings;
  /** Kept for call-site compatibility; account-gated integrations are gone. */
  signedIn?: boolean;
  /** Kept for call-site compatibility; plan gating is removed. */
  plan?: unknown;
  envConfig: EnvConfigType;
  absServers: ABSServer[];
  opdsCatalogs: OPDSCatalog[];
}

const byStrategy = (strategy: SyncStrategy | undefined, kinds: FlowKind[]) => ({
  sources: strategy === 'send' ? [] : kinds,
  sinks: strategy === 'receive' ? [] : kinds,
});

const fromToken = ({ valid, isNetworkError }: { valid: boolean; isNetworkError?: boolean }) => ({
  ok: valid,
  message: valid ? undefined : isNetworkError ? _('Server unreachable') : _('Sign-in expired'),
});

const passes = (ok: boolean) => ({ ok, message: ok ? undefined : _('Server unreachable') });

const readingConnectors = ({ settings, envConfig }: ConnectorContext): FlowConnector[] => {
  const connectors: FlowConnector[] = [];
  const { readwise, hardcover, neodb, anilist, notion, obsidian } = settings;

  if (readwise?.enabled && readwise.accessToken) {
    connectors.push({
      id: 'readwise',
      title: _('Readwise'),
      sources: [],
      sinks: ['notes'],
      check: async () => fromToken(await new ReadwiseClient(readwise).validateToken()),
    });
  }
  if (hardcover?.enabled && isHardcoverConnected(hardcover)) {
    connectors.push({
      id: 'hardcover',
      title: _('Hardcover'),
      sources: ['progress'],
      sinks: ['progress', 'notes'],
      check: async () => {
        const mapStore = new HardcoverSyncMapStore(await envConfig.getAppService());
        const tokens = createHardcoverTokenStore(envConfig);
        await new HardcoverClient(hardcover, mapStore, tokens).checkConnection();
        return { ok: true };
      },
    });
  }
  if (neodb?.enabled && neodb.accessToken) {
    connectors.push({
      id: 'neodb',
      title: _('NeoDB'),
      sources: [],
      sinks: ['progress', 'notes'],
      check: async () => {
        await new NeoDBClient(neodb).getMe();
        return { ok: true };
      },
    });
  }
  if (anilist?.enabled && anilist.accessToken) {
    connectors.push({
      id: 'anilist',
      title: _('AniList'),
      sources: [],
      sinks: ['progress'],
      check: async () => {
        await new AniListClient(anilist.accessToken).getUsername();
        return { ok: true };
      },
    });
  }
  if (notion?.enabled && notion.accessToken && notion.databaseId) {
    connectors.push({
      id: 'notion',
      title: _('Notion'),
      sources: [],
      sinks: ['notes'],
      check: async () => fromToken(await new NotionClient(notion).validateToken()),
    });
  }
  if (obsidian?.enabled && obsidian.folder) {
    connectors.push({
      id: 'obsidian',
      title: _('Obsidian'),
      sources: [],
      sinks: ['notes'],
      check: async () => {
        const appService = await envConfig.getAppService();
        const ok = await appService.isDirectory(obsidian.folder, 'None');
        return { ok, message: ok ? undefined : _('Folder not available') };
      },
    });
  }
  return connectors;
};

const cloudConnectors = ({ settings }: ConnectorContext): FlowConnector[] => {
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

const contentConnectors = (ctx: ConnectorContext): FlowConnector[] => {
  const connectors: FlowConnector[] = [];
  const servers = ctx.absServers.filter((server) => !server.deletedAt && !server.disabled);
  if (servers.length > 0) {
    connectors.push({
      id: 'audiobookshelf',
      title: _('Audiobookshelf'),
      sources: ['books', 'progress'],
      sinks: ['progress'],
      check: async () => {
        const appService = await ctx.envConfig.getAppService();
        await Promise.all(servers.map((server) => createAbsClient(appService, server).getMe()));
        return { ok: true };
      },
    });
  }
  const catalogs = ctx.opdsCatalogs.filter((catalog) => !catalog.deletedAt && !catalog.disabled);
  if (catalogs.length > 0) {
    connectors.push({
      id: 'opds',
      title: _('OPDS Catalogs'),
      sources: ['books'],
      sinks: [],
      check: async () => passes((await Promise.all(catalogs.map(checkCatalogFeed))).every(Boolean)),
    });
  }
  if (isTauriAppPlatform() && isLocalSendEnabled()) {
    connectors.push({
      id: 'localsend',
      title: _('Nearby BookDrop'),
      sources: ['books'],
      sinks: ['books'],
      check: async () => ({
        ok: !!useLocalSendStore.getState().status?.running,
        message: useLocalSendStore.getState().status?.running ? undefined : _('Not running'),
      }),
    });
  }
  return connectors;
};

/** Every integration set up on this device with something to carry. */
export const getFlowConnectors = (ctx: ConnectorContext): FlowConnector[] =>
  [...readingConnectors(ctx), ...cloudConnectors(ctx), ...contentConnectors(ctx)].filter(
    (connector) => connector.sources.length > 0 || connector.sinks.length > 0,
  );

export const runConnectionCheck = async (connector: FlowConnector) => {
  try {
    recordConnectionCheck(connector.id, await connector.check());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    recordConnectionCheck(connector.id, { ok: false, message });
  }
};
