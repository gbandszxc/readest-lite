import { isTauriAppPlatform } from '@/services/environment';
import {
  buildBasePath,
  buildFontsIndexPath,
  buildLibraryPath,
  SYNC_BOOK_CONFIG_FILE,
  SYNC_BOOKS_DIR,
  type SyncRoot,
} from '@/services/sync/file/layout';
import {
  getFile,
  getTextResponse,
  normalizeRootPath,
  type WebDAVConfig,
  WebDAVRequestError,
} from './client';

// Bound both the number of retained paths and their combined UTF-16 text (~8 MiB).
const MAX_ENTRIES = 64;
const MAX_CHARS = 4 * 1024 * 1024;
type Copy = { text: string; etag: string };

// A wildcard or list would let a 304 match a different representation.
const entityTag = /^(?:W\/)?"[!#-~\x80-\xff]*"$/;

/** Each provider owns both its validators and its pending, authenticated reads. */
export const createTextReader = (config: WebDAVConfig, root: SyncRoot) => {
  const base = buildBasePath(root);
  const indexes = new Set([
    buildLibraryPath(root),
    buildFontsIndexPath(root),
    `${base}/resume.json`,
  ]);
  const books = `${base}/${SYNC_BOOKS_DIR}/`;
  const suffix = `/${SYNC_BOOK_CONFIG_FILE}`;
  const isMetadata = (path: string) =>
    indexes.has(path) ||
    (path.startsWith(books) &&
      path.endsWith(suffix) &&
      path.indexOf('/', books.length) === path.length - suffix.length);

  const cache = new Map<string, Copy>();
  const pending = new Map<string, Promise<string | null>>();
  let chars = 0;
  let conditional = true;

  const remove = (path: string) => {
    const copy = cache.get(path);
    if (copy) {
      chars -= copy.text.length;
      cache.delete(path);
    }
  };

  const fetchCopy = async (path: string, previous?: Copy) => {
    let response: Response | null;
    try {
      response = await getTextResponse(config, path, previous?.etag);
    } catch (error) {
      // Browsers hide a CORS preflight rejection behind a TypeError. Only
      // disable conditional requests after the plain GET actually succeeds.
      if (!(previous && error instanceof WebDAVRequestError)) throw error;
      const rejectedHeader = [400, 405, 412, 501].includes(error.status ?? 0);
      const preflight = !isTauriAppPlatform() && error.cause instanceof TypeError;
      if (!rejectedHeader && !preflight) throw error;
      response = await getTextResponse(config, path);
      conditional = false;
      cache.clear();
      chars = 0;
    }
    if (response?.status === 304) {
      const returnedTag = response.headers.get('etag');
      if (returnedTag && returnedTag !== previous?.etag) {
        response = await getTextResponse(config, path);
      }
    }
    if (!response) return null;
    const noStore = /(?:^|,)\s*no-store\s*(?:,|$)/i.test(
      response.headers.get('cache-control') ?? '',
    );
    if (previous && response.status === 304) {
      return noStore ? { text: previous.text, etag: null } : previous;
    }
    const etag = response.headers.get('etag');
    return {
      text: await response.text(),
      etag: !noStore && response.status === 200 && etag && entityTag.test(etag) ? etag : null,
    };
  };

  const read = (rawPath: string): Promise<string | null> => {
    const path = normalizeRootPath(rawPath);
    if (!isMetadata(path)) return getFile(config, path);
    const active = pending.get(path);
    if (active) return active;

    const previous = cache.get(path);
    remove(path);
    const request: Promise<string | null> = fetchCopy(path, previous)
      .then((copy) => {
        // A PUT or subtree DELETE completed during this GET. Follow the newer
        // read instead of publishing the pre-mutation snapshot to any caller.
        if (pending.get(path) !== request) {
          return pending.get(path) ?? cache.get(path)?.text ?? read(path);
        }
        if (conditional && copy?.etag && copy.text.length <= MAX_CHARS) {
          while (cache.size >= MAX_ENTRIES || chars + copy.text.length > MAX_CHARS) {
            remove(cache.keys().next().value!);
          }
          cache.set(path, { text: copy.text, etag: copy.etag });
          chars += copy.text.length;
        }
        return copy?.text ?? null;
      })
      .finally(() => {
        if (pending.get(path) === request) pending.delete(path);
      });
    pending.set(path, request);
    return request;
  };

  const invalidate = (path: string) => {
    const key = normalizeRootPath(path);
    remove(key);
    pending.delete(key);
  };
  const invalidateDirectory = (path: string) => {
    const dir = normalizeRootPath(path);
    const prefix = dir === '/' ? dir : `${dir}/`;
    for (const key of cache.keys()) if (key.startsWith(prefix)) remove(key);
    for (const key of pending.keys()) if (key.startsWith(prefix)) pending.delete(key);
  };
  return { read, invalidate, invalidateDirectory };
};
