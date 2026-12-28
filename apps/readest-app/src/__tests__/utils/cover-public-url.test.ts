// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import { getPublicCoverUrl, isPublicImageUrl } from '@/utils/cover';

// A public cover URL is reused as-is. Readest Cloud's public cover bucket was
// removed with the cloud sync stack, so a local cover has no public URL and
// nothing is uploaded anywhere.
const makeBook = (hash: string, overrides: Partial<Book> = {}): Book =>
  ({
    hash,
    coverHash: `md5of${hash}`,
    title: 'T',
    author: 'A',
    ...overrides,
  }) as Book;

const makeAppService = () => {
  const uploadFileToCloud = vi.fn();
  const exists = vi.fn().mockResolvedValue(true);
  return {
    service: { exists, uploadFileToCloud } as unknown as AppService,
    exists,
    uploadFileToCloud,
  };
};

describe('isPublicImageUrl', () => {
  it('accepts http(s) URLs and rejects local ones', () => {
    expect(isPublicImageUrl('https://example.com/c.png')).toBe(true);
    expect(isPublicImageUrl('http://example.com/c.png')).toBe(true);
    expect(isPublicImageUrl('http://localhost:3000/c.png')).toBe(false);
    expect(isPublicImageUrl('http://127.0.0.1/c.png')).toBe(false);
    expect(isPublicImageUrl('https://asset.localhost/c.png')).toBe(false);
    expect(isPublicImageUrl('data:image/png;base64,AAAA')).toBe(false);
    expect(isPublicImageUrl(undefined)).toBe(false);
    expect(isPublicImageUrl(null)).toBe(false);
  });
});

describe('getPublicCoverUrl', () => {
  it('reuses an already-public coverImageUrl without uploading', async () => {
    const { service, uploadFileToCloud } = makeAppService();
    const book = makeBook('aaa1', { coverImageUrl: 'https://example.com/cover.jpg' });

    await expect(getPublicCoverUrl(book, service)).resolves.toBe('https://example.com/cover.jpg');
    expect(uploadFileToCloud).not.toHaveBeenCalled();
  });

  it('returns undefined for a local or missing cover without uploading', async () => {
    const { service, exists, uploadFileToCloud } = makeAppService();

    for (const coverImageUrl of [
      undefined,
      'https://asset.localhost/cover.png',
      '/cache/cover.png',
      'data:image/png;base64,AAAA',
    ]) {
      await expect(
        getPublicCoverUrl(makeBook('bbb2', { coverImageUrl }), service),
      ).resolves.toBeUndefined();
    }
    expect(exists).not.toHaveBeenCalled();
    expect(uploadFileToCloud).not.toHaveBeenCalled();
  });
});
