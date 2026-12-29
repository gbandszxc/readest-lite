import type { BookDoc } from '@/libs/document';
import {
  parseSmilDocument,
  smilAudioEnds,
  smilPars,
  type SmilPar,
} from '@/services/tts/mediaOverlay/parseSmil';

/**
 * How far the recording's length may be from the audiobook's before the two
 * are treated as different recordings: the tolerance Storyteller allows when it
 * maps its own read-aloud EPUBs onto the audiobook they came from.
 */
const DURATION_TOLERANCE_SEC = 3;

/**
 * How far from a chapter or track start of the audiobook a file may begin and
 * still be taken to begin there. Files are cut at those starts, but one can
 * come out longer than its chapter by the audio frame it ends in (copied AAC),
 * which adds up over a book.
 */
const START_TOLERANCE_SEC = 0.5;

/** One narrated element, placed on the audiobook's timeline. */
export interface OverlayClip {
  sectionIndex: number;
  /** Zip path of the text document: `${textHref}#${textId}` navigates to the element. */
  textHref: string;
  textId: string;
  /** Seconds into the audiobook. */
  start: number;
}

export interface OverlayTimeline {
  duration: number;
  /** Where each audio file the SMIL names starts, in seconds into the audiobook. */
  offsets: Map<string, number>;
  /** Sorted by `start`. */
  clips: OverlayClip[];
}

/** One section's SMIL, read: its narrated elements and how far into each file it reaches. */
interface SectionOverlay {
  sectionIndex: number;
  pars: SmilPar[];
  ends: Map<string, number>;
}

const readSectionOverlay = (sectionIndex: number, href: string, xml: string): SectionOverlay => {
  const doc = parseSmilDocument(xml);
  return {
    sectionIndex,
    pars: doc ? smilPars(doc, href) : [],
    ends: doc ? smilAudioEnds(doc, href) : new Map(),
  };
};

const layOutOverlays = (overlays: SectionOverlay[], starts: number[]): OverlayTimeline | null => {
  const ends = new Map<string, number>();
  for (const overlay of overlays) {
    for (const [audio, end] of overlay.ends) {
      ends.set(audio, Math.max(ends.get(audio) ?? 0, end));
    }
  }
  const offsets = new Map<string, number>();
  let duration = 0;
  let offset = -Infinity;
  let expected = 0;
  const files = [...ends.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const file of files) {
    const distance = (start: number) => Math.abs(start - expected);
    // A very short file ends close to its own start, which the next can't reuse.
    const later = starts.filter((start) => start > offset);
    const nearest = later.reduce((a, b) => (distance(b) < distance(a) ? b : a), Infinity);
    offset = distance(nearest) <= START_TOLERANCE_SEC ? nearest : expected;
    offsets.set(file, offset);
    duration += ends.get(file)!;
    expected = offset + ends.get(file)!;
  }
  const clips = overlays
    .flatMap(({ sectionIndex, pars }) =>
      pars.map((par) => ({
        sectionIndex,
        textHref: par.textHref,
        textId: par.textId,
        start: offsets.get(par.audioHref)! + par.clipBegin,
      })),
    )
    .sort((a, b) => a.start - b.start);
  return clips.length ? { duration, offsets, clips } : null;
};

export const buildOverlayTimeline = (
  overlays: { sectionIndex: number; href: string; xml: string }[],
  starts: number[] = [],
): OverlayTimeline | null =>
  layOutOverlays(
    overlays.map((o) => readSectionOverlay(o.sectionIndex, o.href, o.xml)),
    starts,
  );

/**
 * Reads every section's SMIL from the book and builds its timeline, or null
 * when it has none. Rejects when a file can't be read (a streamed book off the
 * network), so the caller can try again rather than take it for no timeline.
 */
export const loadOverlayTimeline = async (
  book: BookDoc,
  starts: number[] = [],
): Promise<OverlayTimeline | null> => {
  const loadText = book.loadText?.bind(book);
  if (!loadText) return null;
  const overlays = (book.sections ?? []).flatMap((section, sectionIndex) =>
    section.mediaOverlay?.href ? [{ sectionIndex, href: section.mediaOverlay.href }] : [],
  );
  if (!overlays.length) return null;
  // One file at a time, so reading a long recording never holds the page
  // up for long.
  const read: SectionOverlay[] = [];
  for (const { sectionIndex, href } of overlays) {
    const xml = await loadText(href);
    // A missing file would shift every later one: no timeline beats a wrong one.
    if (!xml) return null;
    read.push(readSectionOverlay(sectionIndex, href, xml));
  }
  return layOutOverlays(read, starts);
};

/** True when the recording is as long as the audiobook, so they can be taken as the same one. */
export const matchesAudiobook = (timeline: OverlayTimeline, audiobookDuration: number): boolean =>
  Math.abs(timeline.duration - audiobookDuration) <= DURATION_TOLERANCE_SEC;
