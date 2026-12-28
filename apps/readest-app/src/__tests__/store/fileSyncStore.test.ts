// @vitest-environment node
import { beforeEach, describe, expect, test } from 'vitest';
import { useFileSyncStore } from '@/store/fileSyncStore';

const reset = () =>
  useFileSyncStore.setState({ byKind: {}, activeKind: null, lastErrorByKind: {} });

describe('fileSyncStore', () => {
  beforeEach(reset);

  test('beginSync acquires the mutex and marks the backend syncing', () => {
    const { beginSync } = useFileSyncStore.getState();
    expect(beginSync('webdav', 'Syncing 0 / 3')).toBe(true);
    const s = useFileSyncStore.getState();
    expect(s.activeKind).toBe('webdav');
    expect(s.byKind.webdav?.isSyncing).toBe(true);
    expect(s.byKind.webdav?.progressLabel).toBe('Syncing 0 / 3');
  });

  test('a second run cannot begin while WebDAV holds the lock', () => {
    const { beginSync } = useFileSyncStore.getState();
    expect(beginSync('webdav', 'a')).toBe(true);
    expect(beginSync('webdav', 'b')).toBe(false);
    expect(useFileSyncStore.getState().activeKind).toBe('webdav');
    expect(useFileSyncStore.getState().byKind.webdav?.progressLabel).toBe('a');
  });

  test('endSync releases the lock and resets the backend to idle', () => {
    const { beginSync, endSync } = useFileSyncStore.getState();
    beginSync('webdav', 'a');
    endSync('webdav');
    const s = useFileSyncStore.getState();
    expect(s.activeKind).toBeNull();
    expect(s.byKind.webdav?.isSyncing).toBe(false);
    // Lock is free again.
    expect(s.beginSync('webdav', 'c')).toBe(true);
    expect(useFileSyncStore.getState().activeKind).toBe('webdav');
  });

  test('updateProgress sets the label + detail for the active backend', () => {
    const { beginSync, updateProgress } = useFileSyncStore.getState();
    beginSync('webdav', 'start');
    updateProgress('webdav', 'Uploading 2 / 3', 'Project Hail Mary');
    const p = useFileSyncStore.getState().byKind.webdav;
    expect(p?.progressLabel).toBe('Uploading 2 / 3');
    expect(p?.progressDetail).toBe('Project Hail Mary');
  });

  test('lastError is recorded per backend and survives endSync until cleared', () => {
    const { beginSync, setLastError, endSync } = useFileSyncStore.getState();
    beginSync('webdav', 'a');
    setLastError('webdav', 'AUTH_FAILED: 401');
    endSync('webdav');
    // The health surface reads this after the run finished.
    expect(useFileSyncStore.getState().lastErrorByKind.webdav).toBe('AUTH_FAILED: 401');
    // A later successful run clears it.
    setLastError('webdav', null);
    expect(useFileSyncStore.getState().lastErrorByKind.webdav).toBeNull();
  });
});

describe('fileSyncStore error reporting', () => {
  test('a sync error updates the health status and queues no popup', () => {
    useFileSyncStore.getState().setLastError('webdav', 'GET failed with status 502');

    const state = useFileSyncStore.getState();
    expect(state.lastErrorByKind.webdav).toBe('GET failed with status 502');
    // The error used to fill a report that opened a blocking "Sync failed"
    // dialog over whatever the user was doing. Nothing may queue one now.
    expect(state).not.toHaveProperty('reportByKind');
  });
});

describe('fileSyncStore pass mutex', () => {
  beforeEach(reset);

  test('switchSync keeps the lock held and marks the backend syncing', () => {
    const store = useFileSyncStore.getState();
    expect(store.beginSync('webdav', 'Syncing…')).toBe(true);

    useFileSyncStore.getState().switchSync('webdav', 'Syncing…');

    const s = useFileSyncStore.getState();
    expect(s.activeKind).toBe('webdav');
    expect(s.byKind.webdav?.isSyncing).toBe(true);
    // An auto-sync trying to start mid-pass is still refused.
    expect(useFileSyncStore.getState().beginSync('webdav', 'Syncing…')).toBe(false);
  });

  test('endSync after a switch releases the lock', () => {
    useFileSyncStore.getState().beginSync('webdav', 'Syncing…');
    useFileSyncStore.getState().switchSync('webdav', 'Syncing…');
    useFileSyncStore.getState().endSync('webdav');

    expect(useFileSyncStore.getState().activeKind).toBeNull();
    expect(useFileSyncStore.getState().beginSync('webdav', 'Syncing…')).toBe(true);
  });

  test('switchSync with lock free is a no-op and does not acquire the lock', () => {
    const store = useFileSyncStore.getState();
    store.switchSync('webdav', 'Syncing…');

    const s = useFileSyncStore.getState();
    expect(s.activeKind).toBeNull();
    expect(s.byKind.webdav).toBeUndefined();
    expect(store.beginSync('webdav', 'Syncing…')).toBe(true);
    expect(useFileSyncStore.getState().activeKind).toBe('webdav');
  });
});
