// @vitest-environment happy-dom
import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UpdaterContent, UpdaterWindow } from '@/components/UpdaterWindow';

const { download, verify, install, signature, mainWindow, automatic } = vi.hoisted(() => ({
  mainWindow: vi.fn(),
  automatic: vi.fn(),
  download: vi.fn(),
  verify: vi.fn(),
  install: vi.fn(),
  signature: vi.fn(),
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({
    appService: { isAndroidApp: true, resolveFilePath: async () => '/cache/app.apk' },
  }),
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/utils/window', () => ({ isMainAppWindow: mainWindow }));
vi.mock('@/utils/version', () => ({ getAppVersion: () => '1.2.2' }));
vi.mock('@tauri-apps/plugin-os', () => ({ type: () => 'android', arch: () => 'aarch64' }));
vi.mock('@/services/environment', () => ({ isTauriAppPlatform: () => false }));
vi.mock('@/store/settingsStore', () => ({ useSettingsStore: automatic }));
vi.mock('@/components/Dialog', () => ({
  default: ({ children, isOpen }: { children: ReactNode; isOpen: boolean }) =>
    isOpen ? <div role='dialog'>{children}</div> : null,
}));
vi.mock('@/utils/bridge', () => ({ installPackage: install }));
vi.mock('@/utils/transfer', () => ({ tauriDownload: download }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: verify }));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: signature }));

const root = '/gbandszxc/readest-lite/releases';
const name = 'Readest-Lite-1.2.3-android-arm64.apk';
const update = {
  version: '1.2.3',
  name,
  url: `https://github.com${root}/download/1.2.3/${name}`,
  releaseUrl: `https://github.com${root}/tag/1.2.3`,
};
const click = () => fireEvent.click(screen.getByRole('button', { name: 'Update now' }));

beforeEach(() => {
  vi.resetAllMocks();
  install.mockResolvedValue({ success: true });
  signature.mockImplementation(async () => new Response('signed'));
  mainWindow.mockReturnValue(true);
  automatic.mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  delete window.__READEST_APP_RUN_ID__;
  localStorage.clear();
});

it('waits for settings and only checks the main application window', () => {
  window.__READEST_APP_RUN_ID__ = 'settings';
  automatic.mockReturnValue(false);
  const { rerender } = render(<UpdaterWindow />);
  expect(signature).not.toHaveBeenCalled();
  mainWindow.mockReturnValue(false);
  automatic.mockReturnValue(true);
  rerender(<UpdaterWindow />);
  expect(signature).not.toHaveBeenCalled();
});

it('keeps the pending prompt across remounts and saves the delay only on Ignore', async () => {
  window.__READEST_APP_RUN_ID__ = 'launch';
  const pending = Promise.withResolvers<Response>();
  signature
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(new Response(`<a href="${root}/download/1.2.3/${name}">APK</a>`));
  const { unmount } = render(
    <StrictMode>
      <UpdaterWindow />
    </StrictMode>,
  );
  unmount();
  render(<UpdaterWindow />);
  await act(async () => {
    pending.resolve(new Response(`<include-fragment src="${root}/expanded_assets/1.2.3">`));
  });
  const select = await screen.findByRole('combobox');
  expect(signature).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('link', { name: 'Release notes' }).getAttribute('href')).toBe(
    update.releaseUrl,
  );
  fireEvent.change(select, { target: { value: 'version' } });
  expect(localStorage.getItem('liteUpdateReminder')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Ignore' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(JSON.parse(localStorage.getItem('liteUpdateReminder')!)).toEqual({
    version: '1.2.3',
    until: null,
  });
  expect(download).not.toHaveBeenCalled();
});

it('waits for the complete download even without a size and hands only verified APKs to Android', async () => {
  render(<UpdaterContent update={update} />);
  const pending = Promise.withResolvers<void>();
  download.mockReturnValue(pending.promise);
  click();
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect(verify).not.toHaveBeenCalled();
  expect(install).not.toHaveBeenCalled();
  expect(screen.getByRole('combobox').hasAttribute('disabled')).toBe(true);
  expect(screen.getByRole('button', { name: 'Ignore' }).hasAttribute('disabled')).toBe(true);
  pending.resolve();
  await waitFor(() => expect(install).toHaveBeenCalledWith({ path: '/cache/app.apk' }));
  expect(verify).toHaveBeenCalledWith('prepare_update', {
    path: '/cache/app.apk',
    signature: 'signed',
  });
});

it('blocks a bad signature and allows a retry', async () => {
  render(<UpdaterContent update={update} />);
  verify.mockRejectedValueOnce(new Error('bad signature'));
  click();
  await screen.findByRole('alert');
  expect(install).not.toHaveBeenCalled();
  click();
  await waitFor(() => expect(install).toHaveBeenCalledOnce());
});

it('does not download or install unsigned packages', async () => {
  render(<UpdaterContent update={update} />);
  signature.mockResolvedValueOnce(new Response('', { status: 404 }));
  click();
  await screen.findByRole('alert');
  expect(download).not.toHaveBeenCalled();
  expect(install).not.toHaveBeenCalled();
});
