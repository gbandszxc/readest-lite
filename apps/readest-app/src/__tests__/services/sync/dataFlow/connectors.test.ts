// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { SystemSettings } from '@/types/settings';
import { DEFAULT_SYSTEM_SETTINGS, DEFAULT_WEBDAV_SETTINGS } from '@/services/constants';

const checkFileSyncBackend = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/services/sync/file/providerRegistry', () => ({
  checkFileSyncBackend,
}));
import { getFlowConnectors, runConnectionCheck } from '@/services/sync/dataFlow/connectors';
import { readFlowState, resetFlowLog } from '@/services/sync/dataFlow/log';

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

beforeEach(() => {
  vi.clearAllMocks();
  resetFlowLog();
  checkFileSyncBackend.mockResolvedValue(true);
});

describe('getFlowConnectors', () => {
  test('only emits enabled connectors, WebDAV only for cloud sync', () => {
    const flows = getFlowConnectors(settings());
    expect(flows.map((f) => f.id)).toEqual(['webdav']);
    expect(flows[0]!.sources).toEqual(['progress', 'notes']);
    expect(flows[0]!.sinks).toEqual(['progress', 'notes']);
  });

  test('WebDAV respects strategy and field switches', () => {
    const flows = getFlowConnectors(
      settings({ strategy: 'send', syncProgress: true, syncNotes: false }),
    );
    expect(flows[0]!.sources).toEqual([]);
    expect(flows[0]!.sinks).toEqual(['progress']);

    const receive = getFlowConnectors(settings({ strategy: 'receive', syncBooks: true }));
    expect(receive[0]!.sources).toEqual(['progress', 'notes', 'books']);
    expect(receive[0]!.sinks).toEqual([]);
  });

  test('omits a disconnected WebDAV server', () => {
    expect(getFlowConnectors(settings({ enabled: false }))).toEqual([]);
  });
});

describe('runConnectionCheck', () => {
  test('records successful and failed checks', async () => {
    const webdav = getFlowConnectors(settings())[0]!;
    await runConnectionCheck(webdav);
    expect(readFlowState().checks.webdav).toMatchObject({ ok: true });

    checkFileSyncBackend.mockRejectedValueOnce(new Error('offline'));
    await runConnectionCheck(webdav);
    expect(readFlowState().checks.webdav).toMatchObject({ ok: false, message: 'offline' });
  });
});
