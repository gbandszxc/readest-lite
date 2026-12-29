// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { checkForAppUpdates, ignoreUpdate } from '@/helpers/updater';
import { CHECK_UPDATE_TIMEOUT_MS } from '@/services/constants';

const { read, platform } = vi.hoisted(() => ({
  read: vi.fn(),
  platform: { os: 'windows', arch: 'x86_64' },
}));
vi.mock('@tauri-apps/plugin-os', () => ({
  type: () => platform.os,
  arch: () => platform.arch,
}));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: read }));
vi.mock('@/utils/version', () => ({ getAppVersion: () => '0.9.9' }));

const root = '/gbandszxc/readest-lite/releases';
const fragment = (tag: string) =>
  `<include-fragment src="https://github.com${root}/expanded_assets/${tag}"></include-fragment>`;
const file = (tag: string, name: string) =>
  `<a href="${root}/download/${tag}/${name}">download</a>`;
const pages = new Map<string, string>();
let run = 0;
const relaunch = () => {
  window.__READEST_APP_RUN_ID__ = `run-${++run}`;
};
const release = (version = '1.0.0') => {
  pages.set(root, fragment(version));
  pages.set(
    `${root}/expanded_assets/${version}`,
    file(version, `Readest-Lite-${version}-windows-x86_64.exe`),
  );
};

afterEach(() => {
  delete window.__READEST_APP_RUN_ID__;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  relaunch();
  localStorage.clear();
  platform.os = 'windows';
  platform.arch = 'x86_64';
  pages.clear();
  read.mockReset().mockImplementation(async (url: string) => {
    const page = pages.get(url.replace('https://github.com', ''));
    if (page === undefined) throw new Error(`Unexpected URL ${url}`);
    return new Response(page);
  });
});

test('selects the highest newer matching installer across pages, even if the latest lacks it', async () => {
  pages.set(
    root,
    fragment('0.11.0') + fragment('0.9.9') + `<a href="${root}?page=2" rel="next">Next</a>`,
  );
  pages.set(root + '?page=2', fragment('v0.10.0') + fragment('0.9.10'));
  pages.set(
    root + '/expanded_assets/0.11.0',
    file('0.11.0', 'Readest-Lite-0.11.0-windows-arm64.exe'),
  );
  const name = 'Readest-Lite-0.10.0-windows-x86_64.exe';
  pages.set(root + '/expanded_assets/v0.10.0', file('v0.10.0', name));
  expect(await checkForAppUpdates(false)).toMatchObject({
    version: '0.10.0',
    url: `https://github.com${root}/download/v0.10.0/${name}`,
    releaseUrl: `https://github.com${root}/tag/v0.10.0`,
  });
});
test.each([
  ['android', 'aarch64', 'android-arm64.apk'],
  ['macos', 'aarch64', 'macos-arm64.dmg'],
])('matches only the %s installer', async (os, arch, suffix) => {
  Object.assign(platform, { os, arch });
  pages.set(root, fragment('1.0.0') + fragment('1.1.0-beta.1'));
  const name = 'Readest-Lite-1.0.0-' + suffix;
  pages.set(root + '/expanded_assets/1.0.0', file('1.0.0', name));
  expect(await checkForAppUpdates()).toMatchObject({ version: '1.0.0', name });
  expect(await checkForAppUpdates()).toBeNull();
  expect(await checkForAppUpdates(false)).toMatchObject({ name });
});

test('rejects other repositories, versions, architectures and sidecars', async () => {
  pages.set(root, fragment('1.0.0') + fragment('0.9.9') + fragment('0.9.8'));
  const name = 'Readest-Lite-1.0.0-windows-x86_64.exe';
  pages.set(
    root + '/expanded_assets/1.0.0',
    [
      file('1.0.0', name).replace('gbandszxc', 'another'),
      file('1.0.0', name + '.sig'),
      file('0.9.9', name),
      file('1.0.0', name.replace('x86_64', 'arm64')),
    ].join(''),
  );
  expect(await checkForAppUpdates(false)).toBeNull();
});

test('unsupported architectures never fall back to another build', async () => {
  platform.arch = 'arm';
  expect(await checkForAppUpdates(false)).toBeNull();
  expect(read).not.toHaveBeenCalled();
});

test('checks once per launch across remounts and document reloads, even minutes apart', async () => {
  localStorage.setItem('lastLiteUpdateCheck', String(Date.now()));
  release();
  const first = checkForAppUpdates();
  expect(await checkForAppUpdates()).toBeNull();
  expect(await first).toMatchObject({ version: '1.0.0' });
  vi.resetModules();
  // A new document re-evaluates the module but keeps this launch's localStorage.
  const reloaded = await import('@/helpers/updater');
  expect(await reloaded.checkForAppUpdates()).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
  relaunch();
  expect(await reloaded.checkForAppUpdates()).toMatchObject({ version: '1.0.0' });
  expect(read).toHaveBeenCalledTimes(4);
});

test('a recreated window without the launch ID can still check manually', async () => {
  delete window.__READEST_APP_RUN_ID__;
  release();
  expect(await checkForAppUpdates()).toBeNull();
  expect(read).not.toHaveBeenCalled();
  expect(await checkForAppUpdates(false)).toMatchObject({ version: '1.0.0' });
});

test.each([
  '1',
  '3',
  '7',
] as const)('reminds after exactly %s days, only for the same version', async (delay) => {
  vi.useFakeTimers();
  const expiry = Date.now() + Number(delay) * 86_400_000;
  release();
  ignoreUpdate('1.0.0', delay);
  vi.setSystemTime(expiry - 1);
  expect(await checkForAppUpdates()).toBeNull();
  expect(await checkForAppUpdates(false)).toMatchObject({ version: '1.0.0' });
  release('1.0.1');
  relaunch();
  expect(await checkForAppUpdates()).toMatchObject({ version: '1.0.1' });
  release();
  relaunch();
  vi.setSystemTime(expiry);
  expect(await checkForAppUpdates()).toMatchObject({ version: '1.0.0' });
});

test('a permanent ignore persists across launches and never suppresses the next version', async () => {
  release();
  ignoreUpdate('1.0.0', 'version');
  vi.resetModules();
  // A fresh module proves the ignore survives process-local state.
  const next = await import('@/helpers/updater');
  relaunch();
  const [automatic, manual] = await Promise.all([
    next.checkForAppUpdates(),
    next.checkForAppUpdates(false),
  ]);
  expect(automatic).toBeNull();
  expect(manual).toMatchObject({ version: '1.0.0' });
  expect(read).toHaveBeenCalledTimes(2);
  release('1.0.1');
  relaunch();
  expect(await next.checkForAppUpdates()).toMatchObject({ version: '1.0.1' });
});

test('damaged reminders cannot hide an update', async () => {
  release();
  localStorage.setItem('liteUpdateReminder', '{');
  expect(await checkForAppUpdates()).toMatchObject({ version: '1.0.0' });
});

test('background failures are silent until the next launch, manual failures still surface', async () => {
  const warn = vi.spyOn(console, 'warn');
  const error = vi.spyOn(console, 'error');
  pages.set(root, 'unrecognized page');
  expect(await checkForAppUpdates()).toBeNull();
  expect(await checkForAppUpdates()).toBeNull();
  expect(warn).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledOnce();
  await expect(checkForAppUpdates(false)).rejects.toThrow();
  relaunch();
  pages.set(root, fragment('0.9.9'));
  expect(await checkForAppUpdates()).toBeNull();
  expect(read).toHaveBeenCalledTimes(3);
});

test('an offline launch stays silent and allows a manual check after reconnection', async () => {
  const warn = vi.spyOn(console, 'warn');
  const error = vi.spyOn(console, 'error');
  read.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  expect(await checkForAppUpdates()).toBeNull();
  expect(warn).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
  release();
  expect(await checkForAppUpdates(false)).toMatchObject({ version: '1.0.0' });
});

test('a stalled startup request times out silently and releases the manual retry', async () => {
  vi.useFakeTimers();
  read.mockReturnValueOnce(Promise.withResolvers<Response>().promise);
  const automatic = checkForAppUpdates();
  const manual = expect(checkForAppUpdates(false)).rejects.toThrow('timed out');
  await vi.advanceTimersByTimeAsync(CHECK_UPDATE_TIMEOUT_MS);
  expect(await automatic).toBeNull();
  await manual;
  expect(read.mock.calls[0]![1].signal.aborted).toBe(true);
  release();
  expect(await checkForAppUpdates(false)).toMatchObject({ version: '1.0.0' });
});
