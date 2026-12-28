// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { getWebDAVRowStatus } from '@/components/settings/integrations/cloudSyncStatus';

const _ = (key: string) => key;

describe('getWebDAVRowStatus', () => {
  test('not connected when inactive and unconfigured', () => {
    expect(
      getWebDAVRowStatus(_, {
        enabled: false,
        configured: false,
        syncing: false,
        lastError: null,
      }),
    ).toBe('Not connected');
  });

  test('disconnected when a saved server is switched off', () => {
    expect(
      getWebDAVRowStatus(_, {
        enabled: false,
        configured: true,
        syncing: false,
        lastError: null,
      }),
    ).toBe('Disconnected');
  });

  test('syncing outranks errors and connected', () => {
    expect(
      getWebDAVRowStatus(_, {
        enabled: true,
        configured: true,
        syncing: true,
        lastError: 'boom',
      }),
    ).toBe('Syncing…');
  });

  test('sync failed when enabled with a last error', () => {
    expect(
      getWebDAVRowStatus(_, {
        enabled: true,
        configured: true,
        syncing: false,
        lastError: 'boom',
      }),
    ).toBe('Sync failed');
  });

  test('connected when enabled and configured', () => {
    expect(
      getWebDAVRowStatus(_, {
        enabled: true,
        configured: true,
        syncing: false,
        lastError: null,
      }),
    ).toBe('Connected');
  });

  test('not connected when enabled without server settings', () => {
    expect(
      getWebDAVRowStatus(_, {
        enabled: true,
        configured: false,
        syncing: false,
        lastError: null,
      }),
    ).toBe('Not connected');
  });
});
