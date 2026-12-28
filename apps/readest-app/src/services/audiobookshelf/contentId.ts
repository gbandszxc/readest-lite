import { md5 } from '@/utils/md5';

/** Stable URL-derived server identity, independent of local creation order. */
export const computeAbsServerContentId = (url: string): string =>
  md5(`abs:${url.trim().toLowerCase()}`);
