// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import { withTransferLog } from '@/services/sync/file/transferLog';
import { useTransferStore } from '@/store/transferStore';

const rows = () => Object.values(useTransferStore.getState().transfers);

const baseProvider = (over: Partial<FileSyncProvider> = {}): FileSyncProvider => ({
  rootPath: '/',
  readText: async () => null,
  readBinary: async () => new ArrayBuffer(12),
  head: async () => null,
  list: async () => [],
  writeText: async () => {},
  writeBinary: async () => {},
  ensureDir: async () => {},
  deleteDir: async () => {},
  ...over,
});

beforeEach(() => {
  useTransferStore.setState({ transfers: {}, activeCount: 0, isQueuePaused: false });
});

describe('file-provider transfer log', () => {
  it('logs direct file uploads/downloads with webdav provider and file name', async () => {
    const sync = withTransferLog(baseProvider(), 'webdav');
    await sync.readBinary('/Readest/books/hash/Book.epub');
    await sync.writeText('/Readest/library.json', '[]');
    expect(rows()).toEqual([
      expect.objectContaining({
        kind: 'file',
        provider: 'webdav',
        bookTitle: 'Book.epub',
        type: 'download',
        status: 'completed',
        transferredBytes: 12,
      }),
      expect.objectContaining({
        kind: 'file',
        provider: 'webdav',
        bookTitle: 'library.json',
        type: 'upload',
        status: 'completed',
        transferredBytes: 2,
      }),
    ]);
  });

  it('tracks streaming progress and ignores late native progress events', async () => {
    let emit!: NonNullable<Parameters<NonNullable<FileSyncProvider['downloadStream']>>[2]>;
    let finish!: (ok: boolean) => void;
    const source = baseProvider({
      downloadStream: (_remote, _local, onProgress) => {
        emit = onProgress!;
        return new Promise<boolean>((resolve) => {
          finish = resolve;
        });
      },
    });
    const sync = withTransferLog(source, 'webdav');
    const download = sync.downloadStream!('/Readest/books/hash/Book.epub', '/tmp/book');
    emit({ progress: 5, total: 10, transferSpeed: 2 });
    expect(rows()[0]).toMatchObject({ status: 'in_progress', progress: 50, provider: 'webdav' });
    finish(true);
    await download;
    emit({ progress: 6, total: 10, transferSpeed: 3 });
    expect(rows()[0]).toMatchObject({ status: 'completed', progress: 100 });
  });
});
