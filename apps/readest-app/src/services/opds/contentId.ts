import { md5 } from '@/utils/md5';

/** Stable URL-derived catalog identity (trim + lower-case normalization). */
export const computeOpdsCatalogContentId = (url: string): string =>
  md5(`opds:${url.trim().toLowerCase()}`);
