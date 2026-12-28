// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useSettingsStore } from '@/store/settingsStore';

/**
 * #7799: Disconnect keeps the WebDAV connection so a reconnect is one click,
 * so the connect form offers Forget to remove the saved server address and
 * login from this device.
 */

const saveSettings = vi.fn(async () => {});
const ask = vi.fn(async () => true);

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({
    envConfig: { getAppService: async () => ({ saveSettings, ask }) },
    appService: { ask },
  }),
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string) => key,
}));

vi.mock('@/utils/settingsSync', () => ({
  broadcastGlobalSettings: vi.fn(),
}));

vi.mock('@/services/sync/replicaSettingsSync', () => ({
  publishConnectionForget: vi.fn(async () => {}),
}));

// A Save whose server never answers, to hold it pending.
vi.mock('@/services/sync/providers/webdav/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/sync/providers/webdav/client')>()),
  checkConnection: vi.fn(() => new Promise(() => {})),
}));

import { publishConnectionForget } from '@/services/sync/replicaSettingsSync';
import WebDAVForm from '@/components/settings/integrations/WebDAVForm';

const saved = {
  serverUrl: 'https://dav.example.com',
  username: 'alice',
  password: 'hunter2',
  rootPath: '/Books',
};
const forgotten = { serverUrl: '', username: '', password: '', rootPath: '/' };
const inputs = {
  'webdav-server-url': '',
  'webdav-username': '',
  'webdav-password': '',
  'webdav-root': '/',
};

const setConnection = (values: object = saved, enabled = false) =>
  useSettingsStore.setState({
    settings: { version: 1, webdav: { enabled, deviceId: 'dev-1', ...values } },
  } as never);

beforeEach(() => {
  vi.clearAllMocks();
  ask.mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
});

describe('WebDAV connect form: Forget (#7799)', () => {
  test('Forget clears the saved connection here and empties the form', async () => {
    setConnection();
    render(<WebDAVForm />);

    fireEvent.click(screen.getByRole('button', { name: 'Forget' }));

    await waitFor(() => {
      expect(useSettingsStore.getState().settings.webdav).toMatchObject(forgotten);
    });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(useSettingsStore.getState().settings.webdav).toMatchObject({ deviceId: 'dev-1' });
    // The form empties in an effect, after the store has changed.
    await waitFor(() => {
      for (const [id, value] of Object.entries(inputs)) {
        expect((document.getElementById(id) as HTMLInputElement).value).toBe(value);
      }
    });
    expect(screen.queryByRole('button', { name: 'Forget' })).toBeNull();
  });

  test('cancelling the confirmation keeps the connection', async () => {
    ask.mockResolvedValue(false);
    setConnection();
    render(<WebDAVForm />);

    fireEvent.click(screen.getByRole('button', { name: 'Forget' }));

    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(useSettingsStore.getState().settings.webdav).toMatchObject(saved);
  });

  test('an open form drops the saved values when the connection is forgotten elsewhere', () => {
    setConnection();
    render(<WebDAVForm />);

    // Another window's broadcast, or a pull from a device that forgot it.
    act(() => setConnection(forgotten));

    for (const [id, value] of Object.entries(inputs)) {
      expect((document.getElementById(id) as HTMLInputElement).value).toBe(value);
    }
  });

  test('Forget is disabled while a Save is pending', () => {
    setConnection();
    render(<WebDAVForm />);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('button', { name: 'Forget' })).toHaveProperty('disabled', true);
  });

  test('Save is disabled while a Forget is running', async () => {
    vi.mocked(publishConnectionForget).mockImplementationOnce(() => new Promise(() => {}));
    setConnection();
    render(<WebDAVForm />);

    fireEvent.click(screen.getByRole('button', { name: 'Forget' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    });
  });
});
