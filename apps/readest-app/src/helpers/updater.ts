import semver from 'semver';
import { fetch } from '@tauri-apps/plugin-http';
import { arch, type } from '@tauri-apps/plugin-os';
import { withTimeout } from '@/services/ai/utils/retry';
import { CHECK_UPDATE_TIMEOUT_MS } from '@/services/constants';
import { getAppVersion } from '@/utils/version';

const origin = 'https://github.com';
const releases = '/gbandszxc/readest-lite/releases';
const lastCheck = 'lastLiteUpdateCheck';
const reminderKey = 'liteUpdateReminder';

export interface ReleaseUpdate {
  version: string;
  name: string;
  url: string;
  releaseUrl: string;
}

export type UpdateDelay = '1' | '3' | '7' | 'version';

export function ignoreUpdate(version: string, delay: UpdateDelay) {
  const until = delay === 'version' ? null : Date.now() + Number(delay) * 86_400_000;
  localStorage.setItem(reminderKey, JSON.stringify({ version, until }));
}

function isIgnored(version: string) {
  try {
    const reminder = JSON.parse(localStorage.getItem(reminderKey) || 'null');
    return (
      reminder?.version === version &&
      (reminder.until === null || (Number.isFinite(reminder.until) && reminder.until > Date.now()))
    );
  } catch {
    // Unavailable storage or a damaged preference must not hide a release.
    return false;
  }
}

// The shell injects its process ID and launch time into the initial main window.
// A recreated Android activity retains that ID, a newly spawned webview doesn't get one.
let checkedRun: string | undefined;
function beginStartupCheck() {
  const run = window.__READEST_APP_RUN_ID__;
  if (!run || run === checkedRun) return false;
  checkedRun = run;
  try {
    if (localStorage.getItem(lastCheck) === run) return false;
    localStorage.setItem(lastCheck, run);
  } catch {
    // The in-memory marker still covers remounts when storage is unavailable.
  }
  return true;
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
    if (paths(assets, 'href').includes(path)) {
      return { version, name, url: origin + path, releaseUrl: `${origin}${releases}/tag/${tag}` };
    }
  }
  return null;
}

let checking: Promise<ReleaseUpdate | null> | undefined;

export async function checkForAppUpdates(automatic = true): Promise<ReleaseUpdate | null> {
  try {
    const installer = installers[`${type()}-${arch()}`];
    if (!installer) return null;
    if (automatic && !beginStartupCheck()) return null;
    if (!checking) {
      const controller = new AbortController();
      const lookup = findNewerRelease(getAppVersion(), installer, async (path) => {
        const response = await fetch(origin + path, {
          signal: controller.signal,
          connectTimeout: 5000,
        });
        if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`);
        return response.text();
      });
      // Some native response bodies can stall even after abort. Release the shared
      // request at the deadline so a later manual check can start afresh.
      checking = withTimeout(lookup, CHECK_UPDATE_TIMEOUT_MS, 'Update check timed out', () =>
        controller.abort(),
      ).finally(() => {
        checking = undefined;
      });
    }
    const update = await checking;
    return automatic && update && isIgnored(update.version) ? null : update;
  } catch (error) {
    if (!automatic) throw error;
    return null;
  }
}
