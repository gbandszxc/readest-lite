export interface AudiobookTrack {
  index: number;
  startOffset: number; // seconds from book start
  duration: number; // seconds
  contentUrl: string;
  mimeType: string;
  /** As ffprobe names it, e.g. `aac` or `mp3`. */
  codec?: string;
  /** The audio file's name, e.g. `20686-01.mp3`. */
  title?: string;
  /** The audio file on disk; `size` in bytes. */
  metadata?: { filename?: string; size?: number };
}

export interface AudiobookChapter {
  id: number;
  start: number; // global seconds
  end: number; // global seconds
  title: string;
}
