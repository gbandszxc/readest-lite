// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SystemSettings } from '@/types/settings';

let mockSettings: Partial<SystemSettings> = {};
let mockByKind: Record<string, { isSyncing: boolean }> = {};
let mockLastError: Record<string, string | null> = {};
let mockHardcover: Record<string, { pending: number; lastError: string | null }> = {};

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation:
    () =>
    (key: string, vars?: Record<string, unknown>): string =>
      vars ? `${key}|${JSON.stringify(vars)}` : key,
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: (selector: (s: { settings: Partial<SystemSettings> }) => unknown) =>
    selector({ settings: mockSettings }),
}));
vi.mock('@/store/fileSyncStore', () => ({
  useFileSyncStore: (
    selector: (s: { byKind: unknown; lastErrorByKind: unknown }) => unknown,
  ): unknown => selector({ byKind: mockByKind, lastErrorByKind: mockLastError }),
}));
vi.mock('@/store/hardcoverSyncStore', () => ({
  useHardcoverSyncStore: (selector: (s: { byBook: typeof mockHardcover }) => unknown): unknown =>
    selector({ byBook: mockHardcover }),
}));
vi.mock('@/services/sync/file/runLibrarySync', () => ({
  getReadyFileSyncBackends: (settings: Partial<SystemSettings>) =>
    settings?.webdav?.enabled ? ['webdav'] : [],
}));

const { useCloudSyncStatus } = await import('@/hooks/useCloudSyncStatus');

const NOW = 1_700_000_000_000;

beforeEach(() => {
  mockSettings = {};
  mockByKind = {};
  mockLastError = {};
  mockHardcover = {};
  vi.setSystemTime(NOW);
});

describe('useCloudSyncStatus', () => {
  it('reports WebDAV as synced without sign-in or a plan', () => {
    mockSettings = { webdav: { enabled: true, lastSyncedAt: NOW - 60_000 } } as never;
    const { result } = renderHook(() => useCloudSyncStatus(0));

    expect(result.current.needsSignIn).toBe(false);
    expect(result.current.label).toContain('Synced {{time}}');
    expect(result.current.lastSyncedAt).toBe(NOW - 60_000);
    expect(result.current.providers.map((p) => p.kind)).toEqual(['webdav']);
  });

  it('never asks for sign-in when WebDAV is disabled', () => {
    const { result } = renderHook(() => useCloudSyncStatus(0));
    expect(result.current.needsSignIn).toBe(false);
    expect(result.current.providers).toEqual([]);
    expect(result.current.label).toBe('Never synced');
  });

  it('reports in-flight and failed WebDAV runs', () => {
    mockSettings = { webdav: { enabled: true, lastSyncedAt: NOW - 60_000 } } as never;
    mockByKind = { webdav: { isSyncing: true } };
    const { result, rerender } = renderHook(() => useCloudSyncStatus(0));
    expect(result.current.syncing).toBe(true);
    expect(result.current.label).toBe('Syncing…');

    mockByKind = { webdav: { isSyncing: false } };
    mockLastError = { webdav: 'offline' };
    rerender();
    expect(result.current.failed).toBe(true);
    expect(result.current.label).toBe('Sync failed');
  });

  it('adds Hardcover when connected for an open book', () => {
    mockSettings = {
      webdav: { enabled: true, lastSyncedAt: NOW - 60_000 },
      hardcover: { enabled: true, accessToken: 'token', lastSyncedAt: NOW - 5_000 },
    } as never;
    const { result } = renderHook(() => useCloudSyncStatus(0, 'book-1'));
    expect(result.current.providers.map((p) => p.kind)).toEqual(['webdav', 'hardcover']);
    expect(result.current.lastSyncedAt).toBe(NOW - 5_000);
  });
});
