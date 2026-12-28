// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  opds: vi.fn(async (_verbose?: boolean) => {}),
  pull: vi.fn(async (_full?: boolean, _verbose?: boolean) => {}),
  stages: [] as (() => Promise<void>)[],
}));
vi.mock('@/hooks/useOPDSSubscriptions', () => ({
  useOPDSSubscriptions: () => ({ checkOPDSSubscriptions: h.opds }),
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

    it('pulls the library and then refreshes OPDS subscriptions with no account needed', async () => {
      await refresh();

      expect(h.pull).toHaveBeenCalledWith(fullRefresh, true);
      expect(h.opds).toHaveBeenCalledWith(true);
    });

    it('waits for the library pull before checking OPDS subscriptions', async () => {
      let finishPull!: () => void;
      const order: string[] = [];
      h.pull.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            order.push('pull');
            finishPull = resolve;
          }),
      );
      h.opds.mockImplementationOnce(async () => {
        order.push('opds');
      });

      renderHook(() => useLibraryRefresh(null, h.pull));
      const pending = h.stages[stage]!();
      await vi.waitFor(() => expect(h.pull).toHaveBeenCalled());
      expect(order).toEqual(['pull']);
      finishPull();
      await pending;
      expect(order).toEqual(['pull', 'opds']);
    });
  });
}
