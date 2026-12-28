// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { buildFeedBookUrl } from '@/services/rss/feedBookUrl';

const h = vi.hoisted(() => ({
  envConfig: {},
  getBookData: vi.fn(),
  showFeedUpdate: vi.fn(async () => true),
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: h.envConfig }),
}));

vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: (selector: (s: { getBookData: typeof h.getBookData }) => unknown) =>
    selector({ getBookData: h.getBookData }),
}));

vi.mock('@/app/reader/utils/feedUpdate', () => ({
  showFeedUpdate: h.showFeedUpdate,
}));

import { useProgressSync } from '@/app/reader/hooks/useProgressSync';
import { eventDispatcher } from '@/utils/event';

beforeEach(() => {
  h.getBookData.mockReset();
  h.showFeedUpdate.mockReset().mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useProgressSync', () => {
  it('refreshes a feed book when the reader reopens it', async () => {
    h.getBookData.mockReturnValue({
      book: { url: buildFeedBookUrl('https://example.org/feed.xml') },
    });

    renderHook(() => useProgressSync('feed-1-view1'));

    await waitFor(() => expect(h.showFeedUpdate).toHaveBeenCalledWith(h.envConfig, 'feed-1-view1'));
    expect(h.showFeedUpdate).toHaveBeenCalledTimes(1);
  });

  it('leaves ordinary and unloaded books alone', () => {
    h.getBookData.mockReturnValueOnce({ book: { url: 'https://example.org/book.epub' } });
    renderHook(() => useProgressSync('book-view1'));

    h.getBookData.mockReturnValueOnce(undefined);
    renderHook(() => useProgressSync('missing-view1'));

    expect(h.showFeedUpdate).not.toHaveBeenCalled();
  });

  it('flushes pending local progress for the closing book on sync-book-progress', async () => {
    const dispatchSpy = vi.spyOn(eventDispatcher, 'dispatch');
    renderHook(() => useProgressSync('h1-view1'));

    await eventDispatcher.dispatch('sync-book-progress', { bookKey: 'h1-view1' });

    expect(dispatchSpy.mock.calls.filter(([event]) => event === 'flush-progress-save')).toEqual([
      ['flush-progress-save', { bookKey: 'h1-view1' }],
    ]);
  });

  it('flushes pending local progress when sync-book-progress names no book', async () => {
    const dispatchSpy = vi.spyOn(eventDispatcher, 'dispatch');
    renderHook(() => useProgressSync('h1-view1'));

    await eventDispatcher.dispatch('sync-book-progress');

    expect(dispatchSpy.mock.calls.filter(([event]) => event === 'flush-progress-save')).toEqual([
      ['flush-progress-save', { bookKey: 'h1-view1' }],
    ]);
  });

  it('ignores sync-book-progress for another book and stops listening after unmount', async () => {
    const dispatchSpy = vi.spyOn(eventDispatcher, 'dispatch');
    const { unmount } = renderHook(() => useProgressSync('h1-view1'));

    await eventDispatcher.dispatch('sync-book-progress', { bookKey: 'other-view1' });
    expect(dispatchSpy).not.toHaveBeenCalledWith('flush-progress-save', expect.anything());

    unmount();
    await eventDispatcher.dispatch('sync-book-progress', { bookKey: 'h1-view1' });
    expect(dispatchSpy).not.toHaveBeenCalledWith('flush-progress-save', expect.anything());
  });
});
