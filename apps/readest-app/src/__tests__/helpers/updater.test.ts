// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from 'vitest';
import { checkForAppUpdates } from '@/helpers/updater';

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

beforeEach(() => {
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

test('a failed background check does not throttle retries or report a false latest version', async () => {
  pages.set(root, 'unrecognized page');
  expect(await checkForAppUpdates()).toBeNull();
  await expect(checkForAppUpdates(false)).rejects.toThrow();
  pages.set(root, fragment('0.9.9'));
  expect(await checkForAppUpdates()).toBeNull();
  expect(read).toHaveBeenCalledTimes(3);
});
