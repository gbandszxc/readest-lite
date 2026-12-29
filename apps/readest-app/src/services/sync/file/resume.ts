import type { Book } from '@/types/book';
import type { WebDAVSettings } from '@/types/settings';
import { buildBasePath, type SyncRoot } from './layout';
import { createFileSyncProvider } from './providerRegistry';

// Small optional pointer for a reader whose library window hasn't published
// its index yet. Never use it to navigate: config.json owns the exact position.
export type ResumeHint = Pick<Book, 'hash' | 'lastChapter'> & {
  lastReadAt: number;
  progress: [number, number];
};
export const resumePath = (root: SyncRoot) => buildBasePath(root) + '/resume.json';

export async function readResumeHint(webdav?: WebDAVSettings): Promise<ResumeHint | null> {
  if (!webdav?.enabled || webdav.syncProgress === false || webdav.strategy === 'send') return null;
  try {
    const provider = await createFileSyncProvider('webdav', { webdav });
    if (!provider) return null;
    return parseResumeHint(await provider.readText(resumePath(provider.rootPath)));
  } catch {
    return null;
  }
}

export function parseResumeHint(raw: string | null): ResumeHint | null {
  if (!raw) return null;
  try {
    const hint: ResumeHint = JSON.parse(raw);
    if (
      typeof hint?.hash !== 'string' ||
      !Number.isSafeInteger(hint.lastReadAt) ||
      hint.lastReadAt <= 0 ||
      !Array.isArray(hint.progress) ||
      hint.progress.length !== 2 ||
      !hint.progress.every(Number.isFinite) ||
      hint.progress[1] <= 0 ||
      (hint.lastChapter !== undefined && typeof hint.lastChapter !== 'string')
    )
      return null;
    return {
      hash: hint.hash,
      lastReadAt: hint.lastReadAt,
      lastChapter: hint.lastChapter,
      progress: hint.progress,
    };
  } catch {
    // Offline, older server or broken hint: the local shelf still works.
    return null;
  }
}
