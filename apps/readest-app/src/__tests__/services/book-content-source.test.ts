// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { describe, expect, test, vi } from 'vitest';
import { exportBook, getBookFileSize } from '@/services/bookService';
import { getLocalBookFilename } from '@/utils/book';
import type { Book } from '@/types/book';
import type { BaseDir, FileSystem } from '@/types/system';

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    hash: 'bookhash',
    format: 'EPUB',
    title: 'sample',
    author: 'Author',
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    downloadedAt: 1,
    ...overrides,
  };
}

function makeFs(options: {
  existing?: Array<[string, BaseDir]>;
  files?: Record<string, File>;
}): FileSystem {
  const existing = new Set((options.existing ?? []).map(([path, base]) => `${base}:${path}`));
  const files = options.files ?? {};
  return {
    resolvePath: vi.fn(),
    getURL: vi.fn(),
    getBlobURL: vi.fn(),
    getImageURL: vi.fn(),
    openFile: vi.fn(async (path: string, base: BaseDir) => {
      const file = files[`${base}:${path}`];
      if (!file) throw new Error(`missing ${base}:${path}`);
      return file;
    }),
    copyFile: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    removeFile: vi.fn(),
    readDir: vi.fn().mockResolvedValue([]),
    createDir: vi.fn(),
    removeDir: vi.fn(),
    exists: vi.fn(async (path: string, base: BaseDir) => existing.has(`${base}:${path}`)),
    stats: vi.fn(),
    getPrefix: vi.fn(),
  };
}

describe('book content source resolution', () => {
  test('getBookFileSize reads external in-place sources when no managed copy exists', async () => {
    const book = makeBook({ filePath: '/Users/me/Library/sample.epub' });
    const fs = makeFs({
      existing: [[book.filePath!, 'None']],
      files: {
        'None:/Users/me/Library/sample.epub': new File(['external content'], 'sample.epub'),
      },
    });

    await expect(getBookFileSize(fs, book)).resolves.toBe('external content'.length);
    expect(fs.openFile).toHaveBeenCalledWith('/Users/me/Library/sample.epub', 'None');
  });

  test('exports a renamed book through the native save dialog without a temporary copy', async () => {
    const bytes = await readFile(new URL('../fixtures/data/sample-alice.epub', import.meta.url));
    const book = makeBook({ sourceTitle: 'Alice', title: 'My Alice' });
    const path = getLocalBookFilename(book);
    const file = new File([new Uint8Array(bytes)], 'Alice.epub', { type: 'application/epub+zip' });
    const fs = makeFs({ existing: [[path, 'Books']], files: { [`Books:${path}`]: file } });
    const copyFile = vi.fn();
    const saveFile = vi.fn().mockResolvedValue(true);

    await exportBook(fs, book, {
      appPlatform: 'tauri',
      isIOSApp: false,
      resolveFilePath: async () => path,
      copyFile,
      saveFile,
    });

    expect(copyFile).not.toHaveBeenCalled();
    expect(saveFile).toHaveBeenCalledWith('My Alice.epub', expect.any(ArrayBuffer), {
      mimeType: file.type,
    });
    expect(Buffer.from(saveFile.mock.calls[0]![1]).equals(bytes)).toBe(true);
  });

  test('exports the external file on iOS when the managed copy is missing', async () => {
    const bytes = await readFile(new URL('../fixtures/data/sample-alice.epub', import.meta.url));
    const book = makeBook({ filePath: '/Users/me/Library/sample.epub' });
    const fs = makeFs({
      existing: [[book.filePath!, 'None']],
      files: {
        'None:/Users/me/Library/sample.epub': new File([new Uint8Array(bytes)], 'sample.epub', {
          type: 'application/epub+zip',
        }),
      },
    });
    const resolveFilePath = vi.fn(async (path: string, base: BaseDir) => `${base}:${path}`);
    const copyFile = vi.fn();
    const saveFile = vi.fn().mockResolvedValue(true);

    await exportBook(fs, book, {
      appPlatform: 'tauri',
      isIOSApp: true,
      resolveFilePath,
      copyFile,
      saveFile,
    });

    expect(resolveFilePath).toHaveBeenCalledWith('/Users/me/Library/sample.epub', 'None');
    expect(resolveFilePath).not.toHaveBeenCalledWith(getLocalBookFilename(book), 'Books');
    expect(copyFile).not.toHaveBeenCalled();
    expect(saveFile).toHaveBeenCalledWith('sample.epub', expect.any(ArrayBuffer), {
      filePath: 'None:/Users/me/Library/sample.epub',
      mimeType: 'application/epub+zip',
    });
  });
});
