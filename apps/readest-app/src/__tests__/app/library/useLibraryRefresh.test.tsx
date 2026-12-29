// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  pull: vi.fn(async (_full?: boolean, _verbose?: boolean) => {}),
  stages: [] as (() => Promise<void>)[],
}));
vi.mock('@/hooks/usePullToRefresh', () => ({
  usePullToRefresh: (_scroller: unknown, ...stages: (() => Promise<void>)[]) => {
    h.stages = stages;
  },
}));

import { useLibraryRefresh } from '@/app/library/hooks/useLibraryRefresh';

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

for (const [stage, fullRefresh] of [false, true].entries()) {
  describe(`library refresh stage ${stage + 1}`, () => {
    const refresh = async () => {
      renderHook(() => useLibraryRefresh(null, h.pull));
      await act(() => h.stages[stage]!());
    };

    it('requests a verbose library refresh', async () => {
      await refresh();

      expect(h.pull).toHaveBeenCalledWith(fullRefresh, true);
    });
  });
}
