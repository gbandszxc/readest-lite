// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

const wsState = vi.hoisted(() => ({
  instances: [] as Array<{
    url: string;
    listeners: Record<string, Array<(event: unknown) => void>>;
    sent: unknown[];
    close: ReturnType<typeof vi.fn>;
    emit: (type: string, event?: unknown) => void;
  }>,
}));

vi.mock('isomorphic-ws', () => ({
  default: class MockWebSocket {
    url: string;
    binaryType = '';
    listeners: Record<string, Array<(event: unknown) => void>> = {};
    sent: unknown[] = [];
    close = vi.fn();
    constructor(url: string) {
      this.url = url;
      wsState.instances.push(this);
    }
    addEventListener(type: string, cb: (event: unknown) => void) {
      (this.listeners[type] ??= []).push(cb);
    }
    removeEventListener(type: string, cb: (event: unknown) => void) {
      this.listeners[type] = (this.listeners[type] ?? []).filter((l) => l !== cb);
    }
    send(data: unknown) {
      this.sent.push(data);
    }
    emit(type: string, event?: unknown) {
      for (const cb of this.listeners[type] ?? []) cb(event);
    }
  },
}));

vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: () => false,
}));

import { EdgeSpeechTTS, type EdgeTTSPayload, hashTTSPayload } from '@/libs/edgeTTS';

const makePayload = (text: string, overrides: Partial<EdgeTTSPayload> = {}): EdgeTTSPayload => ({
  lang: 'en',
  text,
  voice: 'en-US-AriaNeural',
  rate: 1.0,
  pitch: 1.0,
  ...overrides,
});

const makeBinaryAudioFrame = (audio: Uint8Array) => {
  const header = new TextEncoder().encode('Path:audio\r\n');
  const buf = new ArrayBuffer(2 + header.length + audio.length);
  new DataView(buf).setInt16(0, header.length);
  new Uint8Array(buf).set(header, 2);
  new Uint8Array(buf).set(audio, 2 + header.length);
  return buf;
};

const makeMetadataFrame = (text: string, offset: number, duration: number) =>
  'X-RequestId:abc\r\nContent-Type:application/json; charset=utf-8\r\nPath:audio.metadata\r\n\r\n' +
  JSON.stringify({
    Metadata: [
      {
        Type: 'WordBoundary',
        Data: { Offset: offset, Duration: duration, text: { Text: text, Length: text.length } },
      },
    ],
  });

const latestSocket = () => wsState.instances.at(-1)!;

const deliver = (socket: ReturnType<typeof latestSocket>, audio: Uint8Array) => {
  socket.emit('open');
  socket.emit('message', { data: makeBinaryAudioFrame(audio) });
  socket.emit('message', { data: 'Path:turn.end\r\n\r\n' });
};

describe('hashTTSPayload', () => {
  test('is stable for equal payload content', () => {
    expect(hashTTSPayload(makePayload('abc'))).toBe(hashTTSPayload(makePayload('abc')));
  });

  test('differs when payload fields differ', () => {
    expect(hashTTSPayload(makePayload('abc'))).not.toBe(hashTTSPayload(makePayload('abd')));
    expect(hashTTSPayload({ ...makePayload('abc'), pitch: 1.2 })).not.toBe(
      hashTTSPayload(makePayload('abc')),
    );
  });
});

describe('createAudioData', () => {
  beforeEach(() => {
    wsState.instances.length = 0;
  });

  test('returns audio bytes and boundaries from the network on first call', async () => {
    const tts = new EdgeSpeechTTS();
    const promise = tts.createAudioData(makePayload('first call text'));
    await vi.waitFor(() => expect(wsState.instances).toHaveLength(1));
    const ws = latestSocket();
    ws.emit('open');
    ws.emit('message', { data: makeMetadataFrame('hello', 1_000_000, 4_000_000) });
    ws.emit('message', { data: makeBinaryAudioFrame(new Uint8Array([1, 2, 3, 4])) });
    ws.emit('message', { data: 'Path:turn.end\r\n\r\n' });

    const { data, boundaries } = await promise;
    expect(new Uint8Array(data)).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(boundaries).toHaveLength(1);
    expect(boundaries[0]!.text).toBe('hello');
  });

  test('serves the second call from cache with a fresh, non-detached buffer', async () => {
    const tts = new EdgeSpeechTTS();
    const payload = makePayload('cache hit text');
    const first = tts.createAudioData(payload);
    await vi.waitFor(() => expect(wsState.instances).toHaveLength(1));
    deliver(latestSocket(), new Uint8Array([1, 2, 3, 4]));
    const result = await first;

    const second = await tts.createAudioData(payload);
    expect(wsState.instances).toHaveLength(1);
    expect(second.data).not.toBe(result.data);
    expect(result.data.byteLength).toBe(4);
    expect(second.data.byteLength).toBe(4);
  });

  test('sends Romanian spelled out and reports the words as printed', async () => {
    const tts = new EdgeSpeechTTS();
    const promise = tts.createAudioData(makePayload('dl. Pop', { lang: 'ro' }));
    await vi.waitFor(() => expect(wsState.instances).toHaveLength(1));
    const ws = latestSocket();
    ws.emit('open');
    expect(JSON.stringify(ws.sent)).toContain('domnul Pop');
    ws.emit('message', { data: makeMetadataFrame('domnul', 0, 10) });
    ws.emit('message', { data: makeMetadataFrame('Pop', 10, 10) });
    ws.emit('message', { data: makeBinaryAudioFrame(new Uint8Array([5, 6])) });
    ws.emit('message', { data: 'Path:turn.end\r\n\r\n' });

    const { boundaries } = await promise;
    expect(boundaries.map((b) => b.text)).toEqual(['dl.', 'Pop']);
  });

  test('deduplicates concurrent in-flight fetches for the same payload', async () => {
    const tts = new EdgeSpeechTTS();
    const payload = makePayload('concurrent text');
    const p1 = tts.createAudioData(payload);
    const p2 = tts.createAudioData(payload);
    await vi.waitFor(() => expect(wsState.instances).toHaveLength(1));
    deliver(latestSocket(), new Uint8Array([7, 8]));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(wsState.instances).toHaveLength(1);
    expect(new Uint8Array(r1.data)).toEqual(new Uint8Array(r2.data));
  });

  test('a failed fetch is not cached; the next call retries', async () => {
    const tts = new EdgeSpeechTTS();
    const payload = makePayload('retry after failure');
    const first = tts.createAudioData(payload);
    await vi.waitFor(() => expect(wsState.instances).toHaveLength(1));
    latestSocket().emit('error', {});
    await expect(first).rejects.toThrow('WebSocket error occurred.');

    const retry = tts.createAudioData(payload);
    await vi.waitFor(() => expect(wsState.instances).toHaveLength(2));
    deliver(latestSocket(), new Uint8Array([9, 9]));
    const { data } = await retry;
    expect(new Uint8Array(data)).toEqual(new Uint8Array([9, 9]));
  });
});
