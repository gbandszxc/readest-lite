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
import { createWebDAVProvider } from '@/services/sync/providers/webdav/WebDAVProvider';
import {
  buildLibraryPath,
  buildFontsIndexPath,
  buildBookConfigPath,
} from '@/services/sync/file/layout';
import type { WebDAVSettings } from '@/types/settings';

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
  test('allows offline changes without discarding the unsaved connection or starting a sync', async () => {
    const saveSettings = vi.spyOn(useSettingsStore.getState(), 'saveSettings').mockResolvedValue();
    const view = render(<WebDAVForm />);
    fireEvent.change(screen.getByLabelText('Sync folder'), { target: { value: 'Books/new' } });
    view.rerender(<WebDAVForm managing />);
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /Sync Reading Progress/ }));
    expect(saveSettings).toHaveBeenCalledWith(
      envConfig,
      expect.objectContaining({
        webdav: expect.objectContaining({ enabled: false, syncProgress: false, ...saved }),
      }),
    );
    view.rerender(<WebDAVForm />);
    expect(screen.getByLabelText<HTMLInputElement>('Sync folder').value).toBe('Books/new');
    expect(checkConnection).not.toHaveBeenCalled();
    saveSettings.mockRestore();
  });

  test('offers editable presets without sending the previous password to another server', () => {
    render(<WebDAVForm />);
    const provider = screen.getByRole('combobox', { name: 'Provider' });
    const server = screen.getByLabelText('Server URL') as HTMLInputElement;
    for (const url of [
      'https://dav.jianguoyun.com/dav/',
      'https://app.koofr.net/dav/Koofr',
      'https://webdav.pcloud.com',
      'https://ewebdav.pcloud.com',
    ]) {
      fireEvent.change(provider, { target: { value: url } });
      expect(server.value).toBe(url);
    }
    expect((document.getElementById('webdav-password') as HTMLInputElement).value).toBe('');
    fireEvent.change(server, { target: { value: 'https://my.dav/' } });
    expect(server.value).toBe('https://my.dav/');
    expect(checkConnection).not.toHaveBeenCalled();
  });

  test.each([
    'readest',
    'my books',
    'Books/小说',
  ])('uses %s as the actual folder on a new connection', async (folder) => {
    useSettingsStore.setState({ settings: { webdav: { rootPath: '/' } } } as never);
    render(<WebDAVForm />);
    const input = document.getElementById('webdav-root') as HTMLInputElement;
    expect(input.value).toBe('readest');
    fireEvent.change(screen.getByLabelText('Server URL'), { target: { value: saved.serverUrl } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'reader' } });
    fireEvent.change(input, { target: { value: folder } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(persistEnabled).toHaveBeenCalledOnce());
    const mutate = persistEnabled.mock.calls[0]![3] as (s: object) => { webdav: WebDAVSettings };
    const { webdav } = mutate({});
    const { rootPath } = createWebDAVProvider(webdav);
    expect(buildLibraryPath(rootPath)).toBe(`/${folder}/library.json`);
    expect(buildFontsIndexPath(rootPath)).toBe(`/${folder}/fonts.json`);
    expect(buildBookConfigPath(rootPath, 'h')).toBe(`/${folder}/books/h/config.json`);
    expect(checkConnection).toHaveBeenCalledWith(expect.anything(), `/${folder}`, true);
  });

  test('preserves the existing capitalized Readest subtree on reconnect', () => {
    render(<WebDAVForm />);
    expect((document.getElementById('webdav-root') as HTMLInputElement).value).toBe(
      'Books/Readest',
    );
  });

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
        '/Books/Readest',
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

  test('Save never creates folders in receive-only mode', async () => {
    useSettingsStore.setState({
      settings: { webdav: { ...saved, strategy: 'receive', enabled: false } },
    } as never);
    render(<WebDAVForm />);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(persistEnabled).toHaveBeenCalledOnce());
    expect(checkConnection).toHaveBeenCalledWith(expect.anything(), '/Books/Readest', false);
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

test('presets preserve connection, transfer direction and custom categories', () => {
  const spy = vi.spyOn(useSettingsStore.getState(), 'saveSettings').mockResolvedValue();
  const custom = { syncProgress: false, syncNotes: true, syncBooks: false, syncFonts: true };
  useSettingsStore.setState({
    settings: { webdav: { ...saved, enabled: true, strategy: 'receive', ...custom } },
  } as never);
  render(<WebDAVForm managing />);
  const choose = (value: string) =>
    fireEvent.change(screen.getByLabelText('Sync content'), { target: { value } });
  choose('progress');
  const current = () => useSettingsStore.getState().settings.webdav;
  expect(current()).toMatchObject({
    ...saved,
    strategy: 'receive',
    syncBooks: false,
    syncProgress: true,
    syncFonts: false,
    syncNotes: false,
  });
  choose('books');
  expect(current()).toMatchObject({
    syncBooks: true,
    syncProgress: true,
    syncFonts: false,
    syncNotes: false,
  });
  choose('custom');
  expect(current()).toMatchObject({ ...custom, strategy: 'receive' });
  spy.mockRestore();
});
