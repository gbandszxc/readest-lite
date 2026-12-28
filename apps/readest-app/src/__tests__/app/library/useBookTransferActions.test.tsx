// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { SetStateAction } from 'react';

import type { Book } from '@/types/book';
import type { EnvConfigType } from '@/services/environment';
import type { AppService } from '@/types/system';
import type { SystemSettings } from '@/types/settings';
import { INDETERMINATE_PROGRESS, type ProgressHandler } from '@/utils/transfer';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { markBookDeleted } from '@/utils/book';

const routing = vi.hoisted(() => ({
  backends: [] as 'webdav'[],
}));

const runFileBookUpload = vi.hoisted(() => vi.fn(async () => true));
const runFileBookDownload = vi.hoisted(() =>
  vi.fn(
    async (
      _envConfig: EnvConfigType,
      _book: Book,
      _onProgress?: ProgressHandler,
    ): Promise<boolean> => true,
  ),
);

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation:
    () =>
    (text: string, params?: Record<string, string | number>): string => {
      if (!params) return text;
      return Object.entries(params).reduce(
        (acc, [k, v]) => acc.replace(`{{${k}}}`, String(v)),
        text,
      );
    },
}));

vi.mock('@/services/sync/cloudSyncProvider', () => ({
  getActiveFileSyncBackends: () => routing.backends,
}));

vi.mock('@/services/sync/file/runLibrarySync', () => ({
  runFileBookUpload,
  runFileBookDownload,
}));

const { useBookTransferActions } = await import('@/app/library/hooks/useBookTransferActions');
const { eventDispatcher } = await import('@/utils/event');

const deleteBook = vi.fn(async (_book: Book, _action: string) => {});
const envConfig: EnvConfigType = {
  getAppService: async () => ({ deleteBook }) as unknown as AppService,
};

const makeBook = (over: Partial<Book> = {}): Book => ({
  hash: 'book-1',
  format: 'EPUB',
  title: 'Title',
  author: 'Author',
  createdAt: 1000,
  updatedAt: 1000,
  ...over,
});

type ProgressState = { [key: string]: number };

const setup = (appService: AppService | null = null) => {
  const updateBook = vi.fn(async (_envConfig: EnvConfigType, _book: Book) => {});
  let progressState: ProgressState = {};
  const setBooksTransferProgress = vi.fn((updater: SetStateAction<ProgressState>) => {
    progressState = typeof updater === 'function' ? updater(progressState) : updater;
  });
  const { result } = renderHook(() =>
    useBookTransferActions(envConfig, appService, updateBook, setBooksTransferProgress),
  );
  return { result, updateBook, getProgress: () => progressState };
};

beforeEach(() => {
  vi.clearAllMocks();
  routing.backends = [];
  useLibraryStore.getState().setLibrary([]);
  useSettingsStore.setState({ settings: {} as SystemSettings });
});

describe('useBookTransferActions upload routing', () => {
  it('toasts "turn on a provider" and returns false when WebDAV is off', async () => {
    const dispatchSpy = vi.spyOn(eventDispatcher, 'dispatch');
    const { result } = setup();

    const ok = await result.current.handleBookUpload(makeBook());

    expect(runFileBookUpload).not.toHaveBeenCalled();
    expect(ok).toBe(false);
    const toastCalls = dispatchSpy.mock.calls.filter(([event]) => event === 'toast');
    expect(toastCalls).toHaveLength(1);
    expect(toastCalls[0]?.[1]).toMatchObject({
      type: 'info',
      message: 'Turn on a provider in Cloud Sync settings to upload this book',
    });
  });

  it('uploads through WebDAV and reports success', async () => {
    routing.backends = ['webdav'];
    const dispatchSpy = vi.spyOn(eventDispatcher, 'dispatch');
    const { result } = setup();
    const book = makeBook();

    const ok = await result.current.handleBookUpload(book);

    expect(runFileBookUpload).toHaveBeenCalledWith(envConfig, book);
    expect(ok).toBe(true);
    expect(dispatchSpy).toHaveBeenCalledWith(
      'toast',
      expect.objectContaining({ type: 'info', message: 'Book uploaded: Title' }),
    );
  });

  it('reports a failed upload', async () => {
    routing.backends = ['webdav'];
    runFileBookUpload.mockResolvedValueOnce(false);
    const dispatchSpy = vi.spyOn(eventDispatcher, 'dispatch');
    const { result } = setup();

    const ok = await result.current.handleBookUpload(makeBook());

    expect(ok).toBe(false);
    expect(dispatchSpy).toHaveBeenCalledWith(
      'toast',
      expect.objectContaining({ type: 'error', message: 'Failed to upload book: Title' }),
    );
  });
});

describe('useBookTransferActions download routing', () => {
  it('downloads silently from WebDAV when enabled', async () => {
    routing.backends = ['webdav'];
    const dispatchSpy = vi.spyOn(eventDispatcher, 'dispatch');
    const { result, updateBook } = setup();
    const books = [
      makeBook({ uploadedAt: 12345 }),
      makeBook({ hash: 'book-2', uploadedAt: 12345 }),
    ];

    const results = await Promise.all(
      books.map((book) => result.current.handleBookDownload(book, { queued: true, silent: true })),
    );

    expect(results).toEqual([true, true]);
    for (const book of books) {
      expect(runFileBookDownload).toHaveBeenCalledWith(envConfig, book, expect.any(Function));
      expect(updateBook).toHaveBeenCalledWith(envConfig, book);
    }
    expect(dispatchSpy.mock.calls.filter(([event]) => event === 'toast')).toHaveLength(0);
  });

  it('reports a failure when no file backend is enabled', async () => {
    const dispatchSpy = vi.spyOn(eventDispatcher, 'dispatch');
    const { result, updateBook } = setup();

    const ok = await result.current.handleBookDownload(makeBook({ uploadedAt: 12345 }));

    expect(runFileBookDownload).not.toHaveBeenCalled();
    expect(updateBook).not.toHaveBeenCalled();
    expect(ok).toBe(false);
    expect(dispatchSpy).toHaveBeenCalledWith(
      'toast',
      expect.objectContaining({ type: 'error', message: 'Failed to download book: Title' }),
    );
  });

  it('reports a failed WebDAV download', async () => {
    routing.backends = ['webdav'];
    runFileBookDownload.mockResolvedValueOnce(false);
    const dispatchSpy = vi.spyOn(eventDispatcher, 'dispatch');
    const { result } = setup();

    const ok = await result.current.handleBookDownload(makeBook());

    expect(ok).toBe(false);
    expect(dispatchSpy).toHaveBeenCalledWith(
      'toast',
      expect.objectContaining({ type: 'error', message: 'Failed to download book: Title' }),
    );
  });

  it('shows indeterminate progress while a download runs and clears it on completion', async () => {
    routing.backends = ['webdav'];
    let release!: (ok: boolean) => void;
    runFileBookDownload.mockImplementationOnce(
      () =>
        new Promise<boolean>((res) => {
          release = res;
        }),
    );

    const { result, getProgress } = setup();
    const book = makeBook({ uploadedAt: 12345 });
    const promise = result.current.handleBookDownload(book, { queued: true });

    expect(getProgress()).toEqual({ [book.hash]: INDETERMINATE_PROGRESS });

    release(true);
    await promise;
    expect(getProgress()).toEqual({});
  });

  it('reports percentage progress and clears it on completion', async () => {
    vi.useFakeTimers();
    try {
      routing.backends = ['webdav'];
      let release!: () => void;
      let emit!: ProgressHandler;
      runFileBookDownload.mockImplementationOnce(
        (_env, _book, onProgress) =>
          new Promise<boolean>((res) => {
            emit = onProgress!;
            release = () => res(true);
          }),
      );

      const { result, getProgress } = setup();
      const book = makeBook({ uploadedAt: 12345 });
      const promise = result.current.handleBookDownload(book, { queued: false });

      expect(getProgress()).toEqual({ [book.hash]: INDETERMINATE_PROGRESS });

      emit({ progress: 50, total: 100, transferSpeed: 0 });
      await vi.advanceTimersByTimeAsync(1000);
      expect(getProgress()).toEqual({ [book.hash]: 50 });

      release();
      await promise;
      expect(getProgress()).toEqual({});
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores a progress event that arrives after the transfer finished', async () => {
    vi.useFakeTimers();
    try {
      routing.backends = ['webdav'];
      let late!: ProgressHandler;
      runFileBookDownload.mockImplementationOnce(async (_env, _book, onProgress) => {
        late = onProgress!;
        return true;
      });

      const { result, getProgress } = setup();
      const book = makeBook({ uploadedAt: 12345 });
      await result.current.handleBookDownload(book, { queued: true });
      expect(getProgress()).toEqual({});

      late({ progress: 90, total: 100, transferSpeed: 0 });
      await vi.advanceTimersByTimeAsync(5000);
      expect(getProgress()).toEqual({});
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('useBookTransferActions deleting a book while it downloads (#9232)', () => {
  const stamp = (book: Book) => {
    book.downloadedAt = book.coverDownloadedAt = 9000;
  };
  const start = (over: Partial<Book> = {}) => {
    const book = makeBook({ uploadedAt: 12345, ...over });
    useLibraryStore.getState().setLibrary([book]);
    const hook = setup();
    const dispatch = vi.spyOn(eventDispatcher, 'dispatch');
    const run = () => hook.result.current.handleBookDownload(book, { redownload: true });
    return { book, run, dispatch, updateBook: hook.updateBook };
  };

  const arrangeDownload = (during: () => void) => {
    routing.backends = ['webdav'];
    runFileBookDownload.mockImplementationOnce(async (_env, book) => {
      during();
      stamp(book);
      return true;
    });
  };

  it('removes the file it wrote for a deleted book', async () => {
    const { book, run, dispatch, updateBook } = start();
    arrangeDownload(() => markBookDeleted(book, 5000, false));

    expect(await run()).toBe(false);
    expect(book).toMatchObject({ deletedAt: 5000, downloadedAt: null, coverDownloadedAt: null });
    expect(deleteBook).toHaveBeenCalledWith(expect.objectContaining({ hash: 'book-1' }), 'local');
    expect(updateBook).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('removes the file it wrote for a book no longer in the library', async () => {
    const { run, dispatch, updateBook } = start();
    arrangeDownload(() => useLibraryStore.getState().setLibrary([]));

    expect(await run()).toBe(false);
    expect(deleteBook).toHaveBeenCalledWith(expect.objectContaining({ hash: 'book-1' }), 'local');
    expect(updateBook).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('removes the file it wrote for a removed local copy', async () => {
    const { book, run, updateBook } = start({ downloadedAt: 2000 });
    arrangeDownload(() => {
      book.downloadedAt = null;
    });

    expect(await run()).toBe(false);
    expect(book.downloadedAt).toBeNull();
    expect(deleteBook).toHaveBeenCalledWith(expect.objectContaining({ hash: 'book-1' }), 'local');
    expect(updateBook).not.toHaveBeenCalled();
  });

  it('keeps the file it wrote for a book left alone', async () => {
    const { book, run, updateBook } = start();
    arrangeDownload(() => {});

    expect(await run()).toBe(true);
    expect(book).toMatchObject({ downloadedAt: 9000, coverDownloadedAt: 9000 });
    expect(deleteBook).not.toHaveBeenCalled();
    expect(updateBook).toHaveBeenCalledWith(envConfig, book);
  });

  it('keeps a change made to the entry while the book downloads', async () => {
    const { book, run, updateBook } = start({ progress: [1, 100] });
    routing.backends = ['webdav'];
    runFileBookDownload.mockImplementationOnce(async (_env, downloaded) => {
      useLibraryStore.getState().setLibrary([{ ...book, progress: [50, 100], updatedAt: 7000 }]);
      stamp(downloaded);
      return true;
    });

    expect(await run()).toBe(true);
    expect(updateBook).toHaveBeenCalledWith(
      envConfig,
      expect.objectContaining({ progress: [50, 100], updatedAt: 7000, downloadedAt: 9000 }),
    );
  });

  it('does not report a failure for a deleted book', async () => {
    const { book, run, dispatch } = start();
    routing.backends = ['webdav'];
    runFileBookDownload.mockImplementationOnce(async () => {
      markBookDeleted(book, 5000, false);
      return false;
    });

    expect(await run()).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });
});
