import semver from 'semver';
import { fetch } from '@tauri-apps/plugin-http';
import { arch, type } from '@tauri-apps/plugin-os';
import { CHECK_UPDATE_INTERVAL_SEC, CHECK_UPDATE_TIMEOUT_MS } from '@/services/constants';
import { getAppVersion } from '@/utils/version';

const origin = 'https://github.com';
const releases = '/gbandszxc/readest-lite/releases';
const lastCheck = 'lastLiteUpdateCheck';

export interface ReleaseUpdate {
  version: string;
  name: string;
  url: string;
}

const installers: Record<string, string> = {
  'android-aarch64': 'android-arm64.apk',
  'windows-x86_64': 'windows-x86_64.exe',
  'macos-aarch64': 'macos-arm64.dmg',
};

// Read only first-party paths. Never render GitHub HTML or navigate to arbitrary links.
function paths(html: string, attribute: 'src' | 'href') {
  const pattern =
    attribute === 'src'
      ? /<include-fragment\b[^>]*\ssrc="([^"]+)"/gi
      : /<a\b[^>]*\shref="([^"]+)"/gi;
  return Array.from(html.matchAll(pattern), ([, value]) =>
    value!.startsWith(origin + '/') ? value!.slice(origin.length) : value!,
  );
}

export async function findNewerRelease(
  current: string,
  installer: string,
  read: (path: string) => Promise<string>,
): Promise<ReleaseUpdate | null> {
  const candidates = new Map<string, string>();
  const visited = new Set<string>();
  let page: string | undefined = releases;
  while (page && !visited.has(page)) {
    visited.add(page);
    const html = await read(page);
    const prefix = releases + '/expanded_assets/';
    const tags = paths(html, 'src').filter((path) => path.startsWith(prefix));
    if (!tags.length) {
      if (page === releases && html.includes('blankslate')) return null;
      throw new Error('Unexpected GitHub Releases page');
    }
    let newer = false;
    for (const path of tags) {
      const tag = path.slice(prefix.length);
      if (!/^v?\d+\.\d+\.\d+$/.test(tag)) continue;
      const version = semver.valid(tag);
      if (version && semver.gt(version, current)) {
        candidates.set(tag, version);
        newer = true;
      }
    }
    if (!newer && tags.some((path) => semver.valid(path.slice(prefix.length)))) break;
    const next = html.match(/<a\b(?=[^>]*\srel="next")[^>]*>/i)?.[0];
    page =
      next &&
      paths(next, 'href').find(
        (path) =>
          path.startsWith(releases + '?page=') && /^\d+$/.test(path.slice(releases.length + 6)),
      );
  }

  for (const [tag, version] of [...candidates].sort((a, b) => semver.rcompare(a[1], b[1]))) {
    const name = `Readest-Lite-${version}-${installer}`;
    const path = `${releases}/download/${tag}/${name}`;
    const assets = await read(`${releases}/expanded_assets/${tag}`);
    if (paths(assets, 'href').includes(path)) return { version, name, url: origin + path };
  }
  return null;
}

let checking: Promise<ReleaseUpdate | null> | undefined;

export async function checkForAppUpdates(automatic = true): Promise<ReleaseUpdate | null> {
  try {
    const installer = installers[`${type()}-${arch()}`];
    if (!installer) return null;
    const elapsed = Date.now() - Number(localStorage.getItem(lastCheck));
    if (automatic && elapsed >= 0 && elapsed < CHECK_UPDATE_INTERVAL_SEC * 1000) return null;
    if (!checking) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), CHECK_UPDATE_TIMEOUT_MS);
      checking = findNewerRelease(getAppVersion(), installer, async (path) => {
        const response = await fetch(origin + path, {
          signal: controller.signal,
          connectTimeout: 5000,
        });
        if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`);
        return response.text();
      }).finally(() => {
        clearTimeout(timer);
        checking = undefined;
      });
    }
    const update = await checking;
    localStorage.setItem(lastCheck, String(Date.now()));
    return update;
  } catch (error) {
    if (!automatic) throw error;
    console.warn('Update check failed', error);
    return null;
  }
}
