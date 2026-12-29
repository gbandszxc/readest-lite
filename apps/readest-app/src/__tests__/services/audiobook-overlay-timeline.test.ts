import { describe, expect, it } from 'vitest';
import type { BookDoc } from '@/libs/document';
import {
  buildOverlayTimeline,
  loadOverlayTimeline,
  matchesAudiobook,
} from '@/services/audiobook/overlayTimeline';

// A Storyteller read-aloud EPUB splits the audiobook into one file per
// chapter and times each SMIL clip from the start of its own file (#8484).
const smil = (pars: string) => `<?xml version="1.0" encoding="UTF-8"?>
<smil xmlns="http://www.w3.org/ns/SMIL" xmlns:epub="http://www.idpf.org/2007/ops" version="3.0">
  <body><seq>${pars}</seq></body>
</smil>`;

const par = (text: string, audio: string, begin: number, end: number) =>
  `<par>${text ? `<text src="../Text/${text}"/>` : ''}<audio src="../Audio/${audio}" clipBegin="${begin}s" clipEnd="${end}s"/></par>`;

const twoChapters = () =>
  buildOverlayTimeline([
    {
      sectionIndex: 1,
      href: 'OEBPS/Smil/ch1.smil',
      xml: smil(
        par('ch1.xhtml#s1', 'part9.mp3', 0, 4) +
          par('ch1.xhtml#s2', 'part9.mp3', 4, 9.5) +
          // Audio with no text to show (a credits clip) still takes up time.
          par('', 'part9.mp3', 9.5, 12),
      ),
    },
    {
      sectionIndex: 2,
      href: 'OEBPS/Smil/ch2.smil',
      xml: smil(par('ch2.xhtml#s1', 'part10.mp3', 0, 6) + par('ch2.xhtml#s2', 'part10.mp3', 6, 8)),
    },
  ])!;

describe('buildOverlayTimeline', () => {
  it('lays the audio files end to end, in numeric name order, on one timeline', () => {
    const timeline = twoChapters();
    expect(timeline.duration).toBe(20);
    expect(timeline.clips).toEqual([
      { sectionIndex: 1, textHref: 'OEBPS/Text/ch1.xhtml', textId: 's1', start: 0 },
      { sectionIndex: 1, textHref: 'OEBPS/Text/ch1.xhtml', textId: 's2', start: 4 },
      // part10 follows part9 (not before it, as a plain string sort would
      // put it), after the whole of part9 including its text-less tail.
      { sectionIndex: 2, textHref: 'OEBPS/Text/ch2.xhtml', textId: 's1', start: 12 },
      { sectionIndex: 2, textHref: 'OEBPS/Text/ch2.xhtml', textId: 's2', start: 18 },
    ]);
  });

  it('starts each file where the audiobook marks that chapter, so small errors never add up', () => {
    const chapter = (n: number, seconds: number) => ({
      sectionIndex: n,
      href: `OEBPS/Smil/ch${n}.smil`,
      xml: smil(par(`ch${n}.xhtml#s1`, `part${n}.mp3`, 0, seconds)),
    });
    // A file can come out a little longer than the chapter it was cut from:
    // 10 s chapters here.
    const overlays = [1, 2, 3, 4].map((n) => chapter(n, 10.2));
    const starts = (marks?: number[]) =>
      buildOverlayTimeline(overlays, marks)!.clips.map((clip) => Number(clip.start.toFixed(3)));

    expect(starts()).toEqual([0, 10.2, 20.4, 30.6]);
    expect(starts([0, 10, 20, 30])).toEqual([0, 10, 20, 30]);
    // A cut no mark is near (inside a very long chapter) follows the file before it.
    expect(starts([0, 10, 30])).toEqual([0, 10, 20.2, 30]);
    // The match against the audiobook still goes by the files' own length.
    expect(buildOverlayTimeline(overlays, [0, 10, 20, 30])!.duration).toBeCloseTo(40.8);
  });

  it('never starts two files at the same mark, however short the first one is', () => {
    const chapter = (n: number, seconds: number) => ({
      sectionIndex: n,
      href: `OEBPS/Smil/ch${n}.smil`,
      xml: smil(par(`ch${n}.xhtml#s1`, `part${n}.mp3`, 0, seconds)),
    });
    const overlays = [chapter(1, 0.25), chapter(2, 10)];
    const starts = (marks: number[]) =>
      buildOverlayTimeline(overlays, marks)!.clips.map((clip) => clip.start);

    expect(starts([0])).toEqual([0, 0.25]);
    expect(starts([0, 0.3])).toEqual([0, 0.3]);
  });

  it('tells where each audio file starts', () => {
    expect([...twoChapters().offsets]).toEqual([
      ['OEBPS/Audio/part9.mp3', 0],
      ['OEBPS/Audio/part10.mp3', 12],
    ]);
  });

  it('has no timeline for a book without narrated text', () => {
    expect(buildOverlayTimeline([])).toBeNull();
    expect(
      buildOverlayTimeline([
        { sectionIndex: 0, href: 'a.smil', xml: smil(par('', 'part1.mp3', 0, 3)) },
      ]),
    ).toBeNull();
  });
});

describe('loadOverlayTimeline', () => {
  const book = (loadText: () => Promise<string | null>) =>
    ({
      sections: [{ mediaOverlay: { href: 'OEBPS/Smil/ch1.smil' } }],
      loadText,
    }) as unknown as BookDoc;

  it('fails when a file cannot be read, so it can be read again later', async () => {
    // A streamed book reads its files over the network.
    const offline = book(async () => {
      throw new Error('offline');
    });
    await expect(loadOverlayTimeline(offline)).rejects.toThrow('offline');
  });

  it('has no timeline when a file is missing from the book', async () => {
    expect(await loadOverlayTimeline(book(async () => null))).toBeNull();
  });
});

describe('matchesAudiobook', () => {
  it('accepts a recording within a few seconds of the audiobook, and nothing else', () => {
    const timeline = twoChapters();
    expect(matchesAudiobook(timeline, 22.5)).toBe(true);
    expect(matchesAudiobook(timeline, 17.5)).toBe(true);
    // An EPUB aligned to another recording, or one that dropped a chapter.
    expect(matchesAudiobook(timeline, 26)).toBe(false);
    expect(matchesAudiobook(timeline, 0)).toBe(false);
  });
});
