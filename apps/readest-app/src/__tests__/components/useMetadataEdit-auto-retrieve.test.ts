// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BookMetadata } from '@/libs/document';
import { eventDispatcher } from '@/utils/event';

const getAccessToken = vi.hoisted(() => vi.fn<() => Promise<string | null>>());
vi.mock('@/utils/access', () => ({ getAccessToken }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (text: string) => text }));

const { useMetadataEdit } = await import('@/components/metadata/useMetadataEdit');

const metadata = { title: 'Book', author: 'Author', language: 'en' } as BookMetadata;
const tags: string[] = [];

// Auto-Retrieve searches through the metadata server; failures show a toast
// rather than leaving the button spinning with nothing on screen.
describe('useMetadataEdit Auto-Retrieve failure', () => {
  const dispatch = vi.spyOn(eventDispatcher, 'dispatch');

  beforeEach(() => {
    dispatch.mockClear();
    getAccessToken.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  const retrieve = async () => {
    const { result } = renderHook(() => useMetadataEdit(metadata, tags));
    await act(() => result.current.handleAutoRetrieve());
    return result;
  };

  it('reports a failed retrieval without asking for an account', async () => {
    getAccessToken.mockResolvedValue(null);

    const result = await retrieve();

    expect(dispatch).toHaveBeenCalledWith('toast', {
      type: 'error',
      message: 'Failed to retrieve metadata',
    });
    expect(result.current.searchLoading).toBe(false);
    expect(result.current.showSourceSelection).toBe(false);
  });

  it('says the search failed when the server does', async () => {
    getAccessToken.mockResolvedValue('token');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ error: 'Internal server error' }, { status: 500 })),
    );

    await retrieve();

    expect(dispatch).toHaveBeenCalledWith('toast', {
      type: 'error',
      message: 'Failed to retrieve metadata',
    });
  });
});
