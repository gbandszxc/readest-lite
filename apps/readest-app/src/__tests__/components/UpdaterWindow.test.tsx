// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UpdaterContent } from '@/components/UpdaterWindow';

const { download, verify, install, signature } = vi.hoisted(() => ({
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
vi.mock('@/helpers/updater', () => ({ checkForAppUpdates: vi.fn() }));
vi.mock('@/store/settingsStore', () => ({ useSettingsStore: vi.fn() }));
vi.mock('@/components/Dialog', () => ({ default: () => null }));
vi.mock('@/utils/bridge', () => ({ installPackage: install }));
vi.mock('@/utils/transfer', () => ({ tauriDownload: download }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: verify }));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: signature }));

const update = { version: '1.2.3', name: 'app.apk', url: 'https://github.com/example/app.apk' };
const click = () => fireEvent.click(screen.getByRole('button'));

beforeEach(() => {
  vi.resetAllMocks();
  install.mockResolvedValue({ success: true });
  signature.mockImplementation(async () => new Response('signed'));
  render(<UpdaterContent update={update} />);
});
afterEach(cleanup);

it('waits for the complete download even without a size and hands only verified APKs to Android', async () => {
  let finish!: () => void;
  download.mockReturnValue(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  click();
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect(verify).not.toHaveBeenCalled();
  expect(install).not.toHaveBeenCalled();
  finish();
  await waitFor(() => expect(install).toHaveBeenCalledWith({ path: '/cache/app.apk' }));
  expect(verify).toHaveBeenCalledWith('prepare_update', {
    path: '/cache/app.apk',
    signature: 'signed',
  });
});

it('blocks a bad signature and allows a retry', async () => {
  verify.mockRejectedValueOnce(new Error('bad signature'));
  click();
  await screen.findByRole('alert');
  expect(install).not.toHaveBeenCalled();
  click();
  await waitFor(() => expect(install).toHaveBeenCalledOnce());
});

it('does not download or install unsigned packages', async () => {
  signature.mockResolvedValueOnce(new Response('', { status: 404 }));
  click();
  await screen.findByRole('alert');
  expect(download).not.toHaveBeenCalled();
  expect(install).not.toHaveBeenCalled();
});
