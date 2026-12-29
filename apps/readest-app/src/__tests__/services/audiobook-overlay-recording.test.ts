import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookDoc } from '@/libs/document';
import { loadOverlayRecording } from '@/services/audiobook/overlayRecording';
import type { OverlayRecording } from '@/services/tts/mediaOverlay';
import type { PairedAudiobook } from '@/types/book';

const smil = (n: number, seconds: number) =>
  `<smil xmlns="http://www.w3.org/ns/SMIL"><body><par><text src="../Text/ch${n}.xhtml#s1"/><audio src="../Audio/${n}.mp3" clipBegin="0s" clipEnd="${seconds}s"/></par></body></smil>`;

// Two chapters of a read-aloud EPUB, 10 s and 20 s long.
const bookDoc = {
  sections: [1, 2].map((n) => ({ mediaOverlay: { href: `OEBPS/Smil/ch${n}.smil` } })),
  loadText: async (href: string) => (href.includes('ch1') ? smil(1, 10.1) : smil(2, 20.1)),
  loadBlob: vi.fn(),
} as unknown as BookDoc;

// The recording found, or null for none and for one that can't be used.
const found = async (result: ReturnType<typeof loadOverlayRecording>) => {
  const recording = await result;
  return typeof recording === 'string' ? null : (recording as OverlayRecording | null);
};

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('probably');
});

describe('loadOverlayRecording', () => {
  it('uses a locally-paired single-file M4B audiobook for an audio-stripped SMIL EPUB', async () => {
    const localM4b: PairedAudiobook = {
      version: 1,
      title: 'Two Chapters',
      narrator: 'Local Narrator',
      files: [{ id: 'f0', name: 'book.m4b', path: 'h2/audiobook/book.m4b', duration: 30 }],
      chapters: [
        { id: 'f0:0', fileId: 'f0', label: 'One', start: 0, end: 10 },
        { id: 'f0:1', fileId: 'f0', label: 'Two', start: 10, end: 30 },
      ],
      mappings: [{ ebookChapterId: 'ch1.xhtml', audioChapterId: 'f0:0' }],
      createdAt: 1,
    };

    expect(await loadOverlayRecording(bookDoc, localM4b)).toEqual({
      href: 'h2/audiobook/book.m4b',
      narrator: 'Local Narrator',
      offsets: new Map([
        ['OEBPS/Audio/1.mp3', 0],
        ['OEBPS/Audio/2.mp3', 10],
      ]),
    });
  });

  it('uses a locally-paired multi-file audiobook with cumulative track offsets', async () => {
    const localMulti: PairedAudiobook = {
      version: 1,
      narrator: 'Multi Narrator',
      files: [
        { id: 'f0', name: '01.mp3', path: 'h2/audiobook/01.mp3', duration: 10 },
        { id: 'f1', name: '02.mp3', path: 'h2/audiobook/02.mp3', duration: 20 },
      ],
      chapters: [
        { id: 'f0:0', fileId: 'f0', label: 'One', start: 0, end: 10 },
        { id: 'f1:0', fileId: 'f1', label: 'Two', start: 0, end: 20 },
      ],
      mappings: [],
      createdAt: 1,
    };

    expect(await loadOverlayRecording(bookDoc, localMulti)).toEqual({
      href: 'h2/audiobook/01.mp3',
      narrator: 'Multi Narrator',
      offsets: new Map([
        ['OEBPS/Audio/1.mp3', 0],
        ['OEBPS/Audio/2.mp3', 10],
      ]),
      localTracks: [
        { path: 'h2/audiobook/01.mp3', startOffset: 0, duration: 10 },
        { path: 'h2/audiobook/02.mp3', startOffset: 10, duration: 20 },
      ],
    });
  });

  // Several local files play in the web view, which on standard Linux builds
  // has no AAC: the native player still plays them chapter by chapter there.
  it('leaves out local M4A files the web view has no decoder for', async () => {
    vi.mocked(HTMLMediaElement.prototype.canPlayType).mockImplementation((type) =>
      type.includes('mp4a') ? '' : 'probably',
    );
    const localM4a: PairedAudiobook = {
      version: 1,
      files: [
        { id: 'f0', name: '01.m4a', path: 'h2/audiobook/01.m4a', duration: 10 },
        { id: 'f1', name: '02.m4a', path: 'h2/audiobook/02.m4a', duration: 20 },
      ],
      chapters: [],
      mappings: [],
      createdAt: 1,
    };

    expect(await loadOverlayRecording(bookDoc, localM4a)).toBe('codec');
    const mp3s: PairedAudiobook = {
      ...localM4a,
      files: localM4a.files.map((file) => ({ ...file, path: file.path.replace('.m4a', '.mp3') })),
    };
    expect(await found(loadOverlayRecording(bookDoc, mp3s))).not.toBeNull();
  });

  it('takes a paired recording only within the 3-second duration tolerance', async () => {
    const makeLocal = (duration: number): PairedAudiobook => ({
      version: 1,
      files: [{ id: 'f0', name: 'book.m4b', path: 'h2/audiobook/book.m4b', duration }],
      chapters: [{ id: 'f0:0', fileId: 'f0', label: 'One', start: 0, end: duration }],
      mappings: [],
      createdAt: 1,
    });

    // SMIL total duration is 10.1 + 20.1 = 30.2s; 33.2s is right on the 3s tolerance.
    expect(await found(loadOverlayRecording(bookDoc, makeLocal(33.2)))).not.toBeNull();

    // 33.5s is 3.3s off (> 3s).
    expect(await loadOverlayRecording(bookDoc, makeLocal(33.5))).toBe('other-length');
  });
});
