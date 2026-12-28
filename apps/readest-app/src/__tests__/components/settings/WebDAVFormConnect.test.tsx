// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useSettingsStore } from '@/store/settingsStore';
import { eventDispatcher } from '@/utils/event';

const { envConfig, checkConnection, persistEnabled } = vi.hoisted(() => ({
  envConfig: { mark: 'env-config' },
  checkConnection: vi.fn(
    async (): Promise<{ success: boolean; code?: string; message?: string }> => ({
      success: true,
    }),
  ),
  persistEnabled: vi.fn(async (..._args: unknown[]) => {}),
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({
    envConfig,
    appService: { ask: vi.fn(async () => true) },
  }),
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string) => key,
}));

vi.mock('@/services/sync/providers/webdav/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/sync/providers/webdav/client')>()),
  checkConnection,
}));

vi.mock('@/components/settings/integrations/cloudSync', () => ({
  persistCloudProviderEnabled: persistEnabled,
  forgetCloudProviderConnection: vi.fn(async () => {}),
}));

import WebDAVForm from '@/components/settings/integrations/WebDAVForm';

const saved = {
  serverUrl: 'https://dav.example.com',
  username: 'alice',
  password: 'hunter2',
  rootPath: '/Books',
};

const setConnection = (enabled = false) =>
  useSettingsStore.setState({
    settings: { version: 1, webdav: { enabled, deviceId: 'dev-1', ...saved } },
  } as never);

beforeEach(() => {
  vi.clearAllMocks();
  checkConnection.mockResolvedValue({ success: true });
  setConnection();
});

afterEach(() => {
  cleanup();
});

describe('WebDAVForm connection actions', () => {
  test('Test Connection probes the entered server and reports success', async () => {
    const dispatch = vi.spyOn(eventDispatcher, 'dispatch');
    render(<WebDAVForm />);

    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));

    await waitFor(() =>
      expect(checkConnection).toHaveBeenCalledWith(
        {
          serverUrl: 'https://dav.example.com',
          username: 'alice',
          password: 'hunter2',
        },
        '/Books',
      ),
    );
    expect(dispatch).toHaveBeenCalledWith('toast', {
      type: 'info',
      message: 'Connection successful',
    });
  });

  test('Test Connection reports an authentication failure', async () => {
    checkConnection.mockResolvedValueOnce({ success: false, code: 'AUTH_FAILED' });
    const dispatch = vi.spyOn(eventDispatcher, 'dispatch');
    render(<WebDAVForm />);

    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));

    await waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith('toast', {
        type: 'error',
        message: 'Failed to connect: Authentication failed',
      }),
    );
  });

  test('Save probes the connection before enabling WebDAV with the entered settings', async () => {
    const dispatch = vi.spyOn(eventDispatcher, 'dispatch');
    render(<WebDAVForm />);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(persistEnabled).toHaveBeenCalledWith(envConfig, 'webdav', true, expect.any(Function)),
    );
    const mutate = vi.mocked(persistEnabled).mock.calls[0]![3] as (s: unknown) => {
      webdav: Record<string, unknown>;
    };
    expect(
      mutate({
        version: 1,
        webdav: { ...saved, deviceId: 'dev-1', syncProgress: false },
      }).webdav,
    ).toMatchObject({
      ...saved,
      deviceId: 'dev-1',
      syncProgress: false,
    });
    expect(dispatch).toHaveBeenCalledWith('toast', {
      type: 'info',
      message: 'Connected',
    });
  });

  test('Save does not enable WebDAV when the connection probe fails', async () => {
    checkConnection.mockResolvedValueOnce({ success: false, code: 'NETWORK', message: 'offline' });
    const dispatch = vi.spyOn(eventDispatcher, 'dispatch');
    render(<WebDAVForm />);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith('toast', {
        type: 'error',
        message: 'Failed to connect: Network error: offline',
      }),
    );
    expect(persistEnabled).not.toHaveBeenCalled();
  });
});
