// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  canPairAudiobook,
  isAudiobook,
  isLegacyStream,
  splitLibraryOpenIds,
} from '@/utils/audiobook';
import type { Book } from '@/types/book';

describe('audiobook helpers', () => {
  it('distinguishes retired remote entries from local books and RSS feeds', () => {
    expect(isLegacyStream({ format: 'ABS' })).toBe(true);
    expect(isLegacyStream({ format: 'OPDSAUDIO' })).toBe(true);
    expect(isLegacyStream({ format: 'CBZ', url: 'pse://comic' })).toBe(true);
    expect(isLegacyStream({ format: 'M4B' })).toBe(false);
    expect(isLegacyStream({ format: 'EPUB', url: 'feed://example' })).toBe(false);
  });
  it('isAudiobook is true for an M4B imported into the library (#9153)', () => {
    expect(isAudiobook({ format: 'M4B' })).toBe(true);
  });
});

describe('splitLibraryOpenIds', () => {
  const books: Record<string, Pick<Book, 'format' | 'metadata'>> = {
    a1: { format: 'M4B' },
    a2: { format: 'M4B' },
    e1: { format: 'EPUB', metadata: undefined },
    e2: { format: 'EPUB', metadata: undefined },
  };
  const lookup = (hash: string) => books[hash];

  it('routes a single audiobook straight to the player', () => {
    expect(splitLibraryOpenIds(['a1'], lookup)).toEqual({
      audiobookHash: 'a1',
      readerIds: [],
      droppedAudiobooks: false,
    });
  });

  it('leaves a single reader book untouched', () => {
    expect(splitLibraryOpenIds(['e1'], lookup)).toEqual({
      audiobookHash: null,
      readerIds: ['e1'],
      droppedAudiobooks: false,
    });
  });

  it('drops audiobooks out of a mixed multi-open and flags the drop', () => {
    expect(splitLibraryOpenIds(['e1', 'a1', 'e2'], lookup)).toEqual({
      audiobookHash: null,
      readerIds: ['e1', 'e2'],
      droppedAudiobooks: true,
    });
  });

  it('drops every id when a multi-open is all audiobooks', () => {
    expect(splitLibraryOpenIds(['a1', 'a2'], lookup)).toEqual({
      audiobookHash: null,
      readerIds: [],
      droppedAudiobooks: true,
    });
  });

  it('does not flag a drop when a multi-open has no audiobooks', () => {
    expect(splitLibraryOpenIds(['e1', 'e2'], lookup)).toEqual({
      audiobookHash: null,
      readerIds: ['e1', 'e2'],
      droppedAudiobooks: false,
    });
  });
});

describe('canPairAudiobook', () => {
  const toc = [{ id: 0, label: 'Chapter 1', href: 'ch1.xhtml' }];
  const epubDoc = { toc, rendition: { layout: 'reflowable' } };

  it('allows a reflowable EPUB with a table of contents', () => {
    expect(
      canPairAudiobook({ book: { format: 'EPUB' }, docFormat: 'EPUB', bookDoc: epubDoc }),
    ).toBe(true);
    expect(canPairAudiobook({ book: { format: 'EPUB' }, bookDoc: { toc } })).toBe(true);
  });

  it('rejects fixed-layout EPUBs, books without a table of contents, and unloaded books', () => {
    expect(
      canPairAudiobook({
        book: { format: 'EPUB' },
        docFormat: 'EPUB',
        bookDoc: { toc, rendition: { layout: 'pre-paginated' } },
      }),
    ).toBe(false);
    expect(
      canPairAudiobook({ book: { format: 'EPUB' }, docFormat: 'EPUB', bookDoc: { toc: [] } }),
    ).toBe(false);
    expect(canPairAudiobook({ book: { format: 'EPUB' }, docFormat: 'EPUB', bookDoc: null })).toBe(
      false,
    );
    expect(canPairAudiobook(null)).toBe(false);
  });
});
