// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BookMetadata } from '@/libs/document';
import { eventDispatcher } from '@/utils/event';

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (text: string) => text }));

import { useMetadataEdit } from '@/components/metadata/useMetadataEdit';

const metadata = { title: 'Book', author: 'Author', language: 'en' } as BookMetadata;
const tags: string[] = [];
const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

// Auto-Retrieve searches the local metadata service directly; failures show a
// toast rather than leaving the button spinning with nothing on screen.
describe('useMetadataEdit Auto-Retrieve', () => {
  const dispatch = vi.spyOn(eventDispatcher, 'dispatch');
  const fetchMock = vi.fn();

  beforeEach(() => {
    dispatch.mockClear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  const retrieve = async () => {
    const { result } = renderHook(() => useMetadataEdit(metadata, tags));
    await act(() => result.current.handleAutoRetrieve());
    return result;
  };

  it('reports an HTTP 500 from the metadata provider with an error toast and stops loading', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'Internal Server Error' }), { status: 500 }),
    );

    const result = await retrieve();

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('openlibrary.org/search.json'),
      expect.anything(),
    );
    expect(dispatch).toHaveBeenCalledWith('toast', {
      type: 'error',
      message: 'Failed to retrieve metadata',
    });
    expect(result.current.searchLoading).toBe(false);
    expect(result.current.showSourceSelection).toBe(false);
  });

  it('reports a network failure with an error toast and stops loading', async () => {
    fetchMock.mockRejectedValue(new TypeError('network down'));

    const result = await retrieve();

    expect(dispatch).toHaveBeenCalledWith('toast', {
      type: 'error',
      message: 'Failed to retrieve metadata',
    });
    expect(result.current.searchLoading).toBe(false);
    expect(result.current.showSourceSelection).toBe(false);
  });

  it('does not report an error when a successful search has no matches', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ docs: [] }));

    const result = await retrieve();

    expect(dispatch).not.toHaveBeenCalled();
    expect(result.current.searchLoading).toBe(false);
    expect(result.current.availableSources).toEqual([]);
  });

  it('opens the source selection with what the local service found', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        docs: [{ title: 'Found', author_name: ['Found Author'], language: ['eng'] }],
      }),
    );

    const result = await retrieve();

    expect(dispatch).not.toHaveBeenCalled();
    expect(result.current.searchLoading).toBe(false);
    expect(result.current.showSourceSelection).toBe(true);
    expect(result.current.availableSources).toEqual([
      {
        sourceName: 'openlibrary',
        sourceLabel: 'Open Library',
        confidence: expect.any(Number),
        data: expect.objectContaining({ title: 'Found', author: 'Found Author' }),
      },
    ]);
  });
});
