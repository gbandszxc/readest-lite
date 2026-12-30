import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { useOverlayScrollbars } from 'overlayscrollbars-react';
import 'overlayscrollbars/overlayscrollbars.css';
import ContinueReading from '@/app/library/components/ContinueReading';
import GroupHeader from '@/app/library/components/GroupHeader';
import BookshelfStream, { type ShelfSection } from '@/app/library/components/BookshelfStream';
import { createBookshelf, DEFAULT_BOOKSHELF_ID } from '@/services/bookshelves/definitions';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useSettingsStore } from '@/store/settingsStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { LibraryGroupByType, type SystemSettings } from '@/types/settings';
import type { Book } from '@/types/book';

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: null }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, values?: Record<string, unknown>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(values?.[key] ?? '')),
}));

await import('@/styles/globals.css');

const touchEvent = (type: string, x: number, y: number): Event => {
  const e = new Event(type, { bubbles: true });
  const touch = { clientX: x, clientY: y };
  Object.assign(e, { touches: [touch], changedTouches: [touch] });
  return e;
};

const sampleBooks: Book[] = Array.from({ length: 6 }, (_, index) => ({
  hash: `book-${index}`,
  title: `Book ${index + 1}`,
  author: 'Author',
  format: 'EPUB',
  createdAt: 1000 + index,
  updatedAt: 2000 + index,
  lastReadAt: 3000 - index,
  lastChapter: `Chapter ${index + 1}: Sample Heading`,
  progress: [73, 100],
  readingStatus: 'reading',
}));

const sections: ShelfSection[] = [
  {
    definition: { ...createBookshelf('Books', DEFAULT_BOOKSHELF_ID), layout: 'grid' },
    items: sampleBooks,
    hideHeading: true,
  },
];

const TestLibrary = ({
  header,
  onRefresh,
}: {
  header: 'continue' | 'group';
  onRefresh: () => Promise<void>;
}) => {
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [initialize, osInstance] = useOverlayScrollbars({
    defer: false,
    options: { scrollbars: { autoHide: 'scroll' } },
  });

  useEffect(() => {
    const root = scroller?.parentElement;
    if (scroller && root) {
      initialize({ target: root, elements: { viewport: scroller } });
    }
    return () => osInstance()?.destroy();
  }, [scroller, initialize, osInstance]);

  usePullToRefresh(scroller as HTMLDivElement | null, onRefresh);

  return (
    <div className='bg-base-200 flex h-[844px] w-[390px] flex-col overflow-hidden'>
      <div className='titlebar flex h-[52px] shrink-0 items-center px-4'>Search</div>
      {header === 'continue' ? (
        <ContinueReading books={sampleBooks} hint={null} onOpen={async () => true} />
      ) : (
        <GroupHeader
          groupBy={LibraryGroupByType.Series}
          groupName='Sample Series'
          books={sampleBooks}
          onOpenBook={() => {}}
        />
      )}
      <div className='flex min-h-0 flex-1 flex-col'>
        <BookshelfStream
          sections={sections}
          autoColumns={true}
          fixedColumns={3}
          onScrollerRef={(el) => setScroller(el instanceof HTMLElement ? el : null)}
          renderItem={(item) => (
            <div className='py-2' data-testid='book-card'>
              <div className='bg-base-300 aspect-28/41 w-full rounded-sm' />
              <div className='mt-1 truncate text-xs'>
                {'title' in item ? item.title : item.name}
              </div>
            </div>
          )}
        />
      </div>
    </div>
  );
};

const initialSettings = useSettingsStore.getState().settings;

afterEach(async () => {
  cleanup();
  useSettingsStore.setState({ settings: initialSettings });
  useFileSyncStore.setState({ byKind: {}, lastErrorByKind: {} });
  vi.restoreAllMocks();
  await page.viewport(1280, 900);
});

describe('usePullToRefresh geometry in Chromium', () => {
  it('keeps the spinner strictly between ContinueReading and the first shelf row', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
    );
    await page.viewport(390, 844);
    useSettingsStore.setState({
      settings: {
        ...initialSettings,
        webdav: {
          enabled: true,
          syncProgress: true,
          serverUrl: 'https://example.com/dav',
          username: 'reader',
          lastSyncedAt: Date.now(),
        },
      } as SystemSettings,
    });

    let resolveRefresh!: () => void;
    const onRefresh = () =>
      new Promise<void>((resolve) => {
        resolveRefresh = resolve;
      });

    const { container } = render(<TestLibrary header='continue' onRefresh={onRefresh} />);

    const scroller = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('[data-overlayscrollbars-viewport]');
      expect(el).not.toBeNull();
      return el!;
    });
    const continueBtn = container.querySelector<HTMLElement>('button')!;
    const firstRow = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('.bookshelf-items');
      expect(el).not.toBeNull();
      return el!;
    });

    scroller.dispatchEvent(touchEvent('touchstart', 195, 200));

    for (const dy of [60, 120]) {
      scroller.dispatchEvent(touchEvent('touchmove', 195, 200 + dy));
      const spinner = container.querySelector<HTMLElement>('.pull-refresh-loading')!;
      expect(spinner).not.toBeNull();
      const continueRect = continueBtn.getBoundingClientRect();
      const spinnerRect = spinner.getBoundingClientRect();
      const firstRowRect = firstRow.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();

      expect(spinnerRect.top).toBeGreaterThanOrEqual(continueRect.bottom - 0.5);
      expect(spinnerRect.bottom).toBeLessThanOrEqual(firstRowRect.top + 0.5);
      const spinnerCenterX = spinnerRect.left + spinnerRect.width / 2;
      const scrollerCenterX = scrollerRect.left + scrollerRect.width / 2;
      expect(Math.abs(spinnerCenterX - scrollerCenterX)).toBeLessThanOrEqual(1);
    }

    scroller.dispatchEvent(touchEvent('touchend', 195, 350));
    await waitFor(() => {
      const spinner = container.querySelector<HTMLElement>('.pull-refresh-loading')!;
      expect(spinner.dataset['loading']).toBe('true');
      expect(Math.round(spinner.getBoundingClientRect().height)).toBe(48);
    });
    const spinner = container.querySelector<HTMLElement>('.pull-refresh-loading')!;
    const continueRect = continueBtn.getBoundingClientRect();
    const spinnerRect = spinner.getBoundingClientRect();
    const firstRowRect = firstRow.getBoundingClientRect();
    expect(spinnerRect.top).toBeGreaterThanOrEqual(continueRect.bottom - 0.5);
    expect(spinnerRect.bottom).toBeLessThanOrEqual(firstRowRect.top + 0.5);

    await act(async () => {
      resolveRefresh();
    });
  });

  it('keeps the spinner strictly between GroupHeader and the first shelf row', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
    );
    await page.viewport(390, 844);

    const { container } = render(<TestLibrary header='group' onRefresh={async () => {}} />);

    const scroller = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('[data-overlayscrollbars-viewport]');
      expect(el).not.toBeNull();
      return el!;
    });
    const groupHeader = container.querySelector<HTMLElement>('.titlebar')!
      .nextElementSibling as HTMLElement;
    const firstRow = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('.bookshelf-items');
      expect(el).not.toBeNull();
      return el!;
    });

    scroller.dispatchEvent(touchEvent('touchstart', 195, 200));
    scroller.dispatchEvent(touchEvent('touchmove', 195, 320));

    const spinner = container.querySelector<HTMLElement>('.pull-refresh-loading')!;
    expect(spinner).not.toBeNull();
    const headerRect = groupHeader.getBoundingClientRect();
    const spinnerRect = spinner.getBoundingClientRect();
    const firstRowRect = firstRow.getBoundingClientRect();

    expect(spinnerRect.top).toBeGreaterThanOrEqual(headerRect.bottom - 0.5);
    expect(spinnerRect.bottom).toBeLessThanOrEqual(firstRowRect.top + 0.5);

    scroller.dispatchEvent(touchEvent('touchend', 195, 250));
  });
});
