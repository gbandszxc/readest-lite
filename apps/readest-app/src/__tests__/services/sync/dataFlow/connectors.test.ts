// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { SystemSettings } from '@/types/settings';
import { DEFAULT_SYSTEM_SETTINGS, DEFAULT_WEBDAV_SETTINGS } from '@/services/constants';

const checkFileSyncBackend = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/services/sync/file/providerRegistry', () => ({
  checkFileSyncBackend,
}));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: vi.fn(() => false),
}));
const readwiseValidate = vi.hoisted(() => vi.fn(async () => ({ valid: true })));
vi.mock('@/services/readwise', () => ({
  ReadwiseClient: class {
    validateToken = readwiseValidate;
  },
}));
const absGetMe = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('@/services/audiobookshelf/createClient', () => ({
  createAbsClient: () => ({ getMe: absGetMe }),
}));
const checkCatalogFeed = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/services/opds/feedChecker', () => ({ checkCatalogFeed }));

import { getFlowConnectors, runConnectionCheck } from '@/services/sync/dataFlow/connectors';
import { readFlowState, resetFlowLog } from '@/services/sync/dataFlow/log';
import type { ConnectorContext } from '@/services/sync/dataFlow/connectors';

const settings = (over: Record<string, unknown> = {}): SystemSettings =>
  ({
    ...DEFAULT_SYSTEM_SETTINGS,
    webdav: {
      ...DEFAULT_WEBDAV_SETTINGS,
      enabled: true,
      serverUrl: 'https://dav.example',
      username: 'u',
      password: 'p',
      syncProgress: true,
      syncNotes: true,
      syncBooks: false,
      ...over,
    },
  }) as unknown as SystemSettings;

const ctx = (s = settings(), over: Partial<ConnectorContext> = {}): ConnectorContext => ({
  settings: s,
  envConfig: { getAppService: vi.fn(async () => ({})) } as never,
  absServers: [],
  opdsCatalogs: [],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  resetFlowLog();
  checkFileSyncBackend.mockResolvedValue(true);
});

describe('getFlowConnectors', () => {
  test('only emits enabled connectors, WebDAV only for cloud sync', () => {
    const flows = getFlowConnectors(ctx());
    expect(flows.map((f) => f.id)).toEqual(['webdav']);
    expect(flows[0]!.sources).toEqual(['progress', 'notes']);
    expect(flows[0]!.sinks).toEqual(['progress', 'notes']);
  });

  test('WebDAV respects strategy and field switches', () => {
    const flows = getFlowConnectors(
      ctx(settings({ strategy: 'send', syncProgress: true, syncNotes: false })),
    );
    expect(flows[0]!.sources).toEqual([]);
    expect(flows[0]!.sinks).toEqual(['progress']);

    const receive = getFlowConnectors(ctx(settings({ strategy: 'receive', syncBooks: true })));
    expect(receive[0]!.sources).toEqual(['progress', 'notes', 'books']);
    expect(receive[0]!.sinks).toEqual([]);
  });

  test('omits WebDAV when disabled and includes retained reading/content integrations', () => {
    const s = settings({ enabled: false });
    s.readwise = { ...s.readwise, enabled: true, accessToken: 't' };
    const flows = getFlowConnectors(
      ctx(s, {
        absServers: [{ id: 'a', name: 'ABS', serverUrl: 'http://abs', token: 't' } as never],
        opdsCatalogs: [{ id: 'o', name: 'OPDS', url: 'http://opds' } as never],
      }),
    );
    expect(flows.map((f) => f.id)).toEqual(['readwise', 'audiobookshelf', 'opds']);
  });
});

describe('runConnectionCheck', () => {
  test('records successful and failed checks', async () => {
    const webdav = getFlowConnectors(ctx())[0]!;
    await runConnectionCheck(webdav);
    expect(readFlowState().checks.webdav).toMatchObject({ ok: true });

    checkFileSyncBackend.mockRejectedValueOnce(new Error('offline'));
    await runConnectionCheck(webdav);
    expect(readFlowState().checks.webdav).toMatchObject({ ok: false, message: 'offline' });
  });
});
