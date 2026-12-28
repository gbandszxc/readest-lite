import { isWebAppPlatform } from '@/services/environment';
import type { AppService } from '@/types/system';
import type { ProgressHandler } from '@/utils/transfer';
import { tauriDownload, webDownload } from '@/utils/transfer';
import { getPathFilename } from '@/utils/path';

export interface DownloadFileParams {
  appService: AppService;
  /** Absolute destination path (base 'None') or resolved temp path. */
  dst: string;
  /** Absolute HTTP(S) URL to fetch. */
  url?: string;
  /** Kept for callers that previously passed a cloud key; unused locally. */
  cfp?: string;
  headers?: Record<string, string>;
  singleThreaded?: boolean;
  skipSslVerification?: boolean;
  onProgress?: ProgressHandler;
  /** Cancels it. Only the apps can. */
  signal?: AbortSignal;
}

/**
 * Download a URL to a local path. Content sources (OPDS, Audiobookshelf,
 * Word Lens, ...) all pass the resolved URL themselves; Readest Cloud storage
 * is gone, so a missing URL is an error rather than a cloud lookup.
 */
export const downloadFile = async ({
  appService,
  dst,
  url,
  headers,
  singleThreaded,
  skipSslVerification,
  onProgress,
  signal,
}: DownloadFileParams) => {
  if (!url) throw new Error('No download URL available');
  if (isWebAppPlatform()) {
    const { headers: responseHeaders, blob, dispose } = await webDownload(url, onProgress, headers);
    try {
      // A File wrapper copies nothing: OPFS storage streams it from the download.
      await appService.writeFile(dst, 'None', new File([blob], getPathFilename(dst)));
    } finally {
      await dispose();
    }
    return responseHeaders;
  }
  return await tauriDownload(
    url,
    dst,
    onProgress,
    headers,
    undefined,
    singleThreaded,
    skipSslVerification,
    signal,
  );
};
