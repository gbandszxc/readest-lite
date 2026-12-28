// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({
  envConfig: {},
  backends: [] as string[],
  runFileLibrarySyncPass: vi.fn(),
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: h.envConfig }),
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: Record<string, string | number>) =>
    options ? key.replace(/{{(\w+)}}/g, (_match, name) => String(options[name] ?? '')) : key,
}));

vi.mock('@/services/sync/cloudSyncProvider', () => ({
  getActiveFileSyncBackends: () => h.backends,
}));

vi.mock('@/services/sync/file/runLibrarySync', () => ({
  runFileLibrarySyncPass: h.runFileLibrarySyncPass,
}));

import { useBooksSync } from '@/app/library/hooks/useBooksSync';
import { eventDispatcher } from '@/utils/event';

const syncResult = (overrides: Record<string, unknown> = {}) => ({
  booksSynced: 0,
  failures: 0,
  indexPushFailed: false,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.backends = ['webdav'];
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useBooksSync', () => {
  it('runs the WebDAV pass and reports the synced count for a verbose pull', async () => {
    h.runFileLibrarySyncPass.mockResolvedValueOnce(syncResult({ booksSynced: 2 }));
    const dispatchSpy = vi.spyOn(eventDispatcher, 'dispatch');
    const { result } = renderHook(() => useBooksSync());

    await act(async () => {
      await result.current.pullLibrary(false, true);
    });

    expect(h.runFileLibrarySyncPass).toHaveBeenCalledWith(h.envConfig, expect.any(Function));
    expect(dispatchSpy).toHaveBeenCalledWith('toast', {
      type: 'info',
      message: '2 book(s) synced',
    });
    expect(dispatchSpy.mock.calls.filter(([event]) => event === 'toast')).toHaveLength(1);
  });

  it('does not toast for a quiet pull', async () => {
    h.runFileLibrarySyncPass.mockResolvedValueOnce(syncResult({ booksSynced: 2 }));
    const dispatchSpy = vi.spyOn(eventDispatcher, 'dispatch');
    const { result } = renderHook(() => useBooksSync());

    await act(async () => {
      await result.current.pullLibrary(false, false);
    });

    expect(h.runFileLibrarySyncPass).toHaveBeenCalledTimes(1);
    expect(dispatchSpy).not.toHaveBeenCalledWith('toast', expect.anything());
  });

  it.each([
    ['failed', syncResult({ failures: 1 })],
    ['index-push-failed', syncResult({ indexPushFailed: true })],
    ['aborted', null],
  ])('reports a %s verbose pull as failed', async (_name, result) => {
    h.runFileLibrarySyncPass.mockResolvedValueOnce(result);
    const dispatchSpy = vi.spyOn(eventDispatcher, 'dispatch');
    const { result: hook } = renderHook(() => useBooksSync());

    await act(async () => {
      await hook.current.pullLibrary(false, true);
    });

    expect(dispatchSpy).toHaveBeenCalledWith('toast', {
      type: 'error',
      message: 'Sync failed',
    });
    expect(dispatchSpy.mock.calls.filter(([event]) => event === 'toast')).toHaveLength(1);
  });

  it('pushes the library through the same pass', async () => {
    h.runFileLibrarySyncPass.mockResolvedValueOnce(syncResult());
    const { result } = renderHook(() => useBooksSync());

    await act(async () => {
      await result.current.pushLibrary();
    });

    expect(h.runFileLibrarySyncPass).toHaveBeenCalledWith(h.envConfig, expect.any(Function));
  });

  it('does nothing when no WebDAV backend is active', async () => {
    h.backends = [];
    const { result } = renderHook(() => useBooksSync());

    await act(async () => {
      await result.current.pullLibrary(false, true);
      await result.current.pushLibrary();
    });

    expect(h.runFileLibrarySyncPass).not.toHaveBeenCalled();
  });
});
