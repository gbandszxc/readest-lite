import { usePullToRefresh } from '@/hooks/usePullToRefresh';

export function useLibraryRefresh(
  scroller: HTMLDivElement | null,
  pullLibrary: (fullRefresh?: boolean, verbose?: boolean) => Promise<void>,
) {
  const refresh = async (fullRefresh: boolean) => {
    await pullLibrary(fullRefresh, true);
  };

  usePullToRefresh(
    scroller,
    () => refresh(false),
    () => refresh(true),
  );
}
