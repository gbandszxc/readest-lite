// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, o?: Record<string, unknown>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k) => String(o?.[k] ?? '')),
}));
vi.mock('@/context/EnvContext', () => {
  const env = { envConfig: {}, appService: { isDesktopApp: true, isMacOSApp: true } };
  return { useEnv: () => env };
});
const store = vi.hoisted(() => {
  const state = {
    settings: {
      webdav: { enabled: false, serverUrl: '', username: '', password: '', rootPath: '/' },
    } as Record<string, unknown>,
    requestedSubPage: null as string | null,
    setRequestedSubPage: vi.fn(),
    setSettings: vi.fn(),
    saveSettings: vi.fn(async () => {}),
  };
  const fn = (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state);
  return Object.assign(fn, { getState: () => state, state });
});
vi.mock('@/store/settingsStore', () => ({ useSettingsStore: store }));
vi.mock('@/services/sync/dataFlow/connectors', () => ({ getFlowConnectors: () => [] }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
  isWebAppPlatform: () => false,
}));
vi.mock('@tauri-apps/plugin-os', () => ({ type: () => 'macos' }));
vi.mock('@/app/opds/components/CatalogManager', () => ({ CatalogManager: () => null }));

import { useCustomTranslatorStore } from '@/store/customTranslatorStore';
import IntegrationsPanel from '@/components/settings/IntegrationsPanel';
import { useFileSyncStore } from '@/store/fileSyncStore';

afterEach(() => {
  cleanup();
  useFileSyncStore.setState({ byKind: {}, activeKind: null, lastErrorByKind: {} });
});

describe('IntegrationsPanel cloud sync', () => {
  it('shows a single WebDAV Sync row and no account/other cloud providers', () => {
    render(<IntegrationsPanel />);

    expect(screen.getByRole('button', { name: /WebDAV Sync/ })).toBeTruthy();
    for (const name of [
      /Readest Cloud/,
      /Google Drive/,
      /S3 Storage/,
      /OneDrive/,
      /iCloud/,
      /Dropbox/,
      /KOReader/,
      /BookOrbit/,
      /Grimmory/,
      /Send to Readest/,
      /Discord/,
    ]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('shows WebDAV status and opens the WebDAV sub-page', () => {
    store.state.settings = {
      webdav: {
        enabled: true,
        serverUrl: 'https://dav.example.com',
        username: 'alice',
        password: 'secret',
        rootPath: '/',
      },
    };
    render(<IntegrationsPanel />);
    expect(screen.getByText('Connected')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /WebDAV Sync/ }));
    expect(screen.getByLabelText('Server URL')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });

  it('adds AI services with no account or premium gate', () => {
    store.state.settings = {
      webdav: { enabled: false, serverUrl: '', username: '', password: '', rootPath: '/' },
    };
    useCustomTranslatorStore.setState({ translators: [], loaded: true });
    render(<IntegrationsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /^AI Services/ }));

    expect(screen.getByRole('button', { name: 'Add AI Service' })).toBeTruthy();
    expect(screen.queryByText(/Readest Cloud AI/)).toBeNull();
    expect(screen.queryByText('Premium')).toBeNull();
  });
});
