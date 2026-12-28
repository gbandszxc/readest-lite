// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BookMetadata } from '@/libs/document';
import { eventDispatcher } from '@/utils/event';

const searchMetadata = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (text: string) => text }));
vi.mock('@/libs/metadata', () => ({ searchMetadata }));

import { useMetadataEdit } from '@/components/metadata/useMetadataEdit';

const metadata = { title: 'Book', author: 'Author', language: 'en' } as BookMetadata;
const tags: string[] = [];

// Auto-Retrieve searches the local metadata service directly; failures show a
// toast rather than leaving the button spinning with nothing on screen.
describe('useMetadataEdit Auto-Retrieve', () => {
  const dispatch = vi.spyOn(eventDispatcher, 'dispatch');

  beforeEach(() => {
    dispatch.mockClear();
    searchMetadata.mockReset();
  });

  const retrieve = async () => {
    const { result } = renderHook(() => useMetadataEdit(metadata, tags));
    await act(() => result.current.handleAutoRetrieve());
    return result;
  };

  it('reports a failed retrieval with an error toast and stops loading', async () => {
    searchMetadata.mockRejectedValue(new Error('network down'));

    const result = await retrieve();

    expect(searchMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Book', author: 'Author' }),
    );
    expect(dispatch).toHaveBeenCalledWith('toast', {
      type: 'error',
      message: 'Failed to retrieve metadata',
    });
    expect(result.current.searchLoading).toBe(false);
    expect(result.current.showSourceSelection).toBe(false);
  });

  it('opens the source selection with what the local service found', async () => {
    const found = {
      metadata: { title: 'Found', author: 'Found Author' },
      providerName: 'openlibrary',
      providerLabel: 'Open Library',
      confidence: 0.9,
    };
    searchMetadata.mockResolvedValue([found]);

    const result = await retrieve();

    expect(dispatch).not.toHaveBeenCalled();
    expect(result.current.searchLoading).toBe(false);
    expect(result.current.showSourceSelection).toBe(true);
    expect(result.current.availableSources).toEqual([
      {
        sourceName: 'openlibrary',
        sourceLabel: 'Open Library',
        confidence: 0.9,
        data: found.metadata,
      },
    ]);
  });
});
