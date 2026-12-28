import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { page } from 'vitest/browser';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import { useSettingsStore } from '@/store/settingsStore';
import BookItem from '@/app/library/components/BookItem';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (text: string) => text }));
vi.mock('@/hooks/useMedianPageDurationSecs', () => ({
  useMedianPageDurationSecs: () => undefined,
}));
vi.mock('@/components/BookCover', () => ({ default: () => null }));
await import('@/styles/globals.css');

afterEach(() => {
  cleanup();
  useSettingsStore.setState({ settings: {} as SystemSettings });
});

const book: Book = {
  hash: 'local-only',
  title: 'Moby Dick',
  author: 'Herman Melville',
  format: 'EPUB',
  createdAt: 1,
  updatedAt: 1,
};

// The box a tap lands on: the button, grown by its ::before when it has one.
const hitArea = (button: HTMLElement) => {
  const box = button.getBoundingClientRect();
  const before = getComputedStyle(button, '::before');
  const width = before.content === 'none' ? 0 : Number.parseFloat(before.width) || 0;
  const height = before.content === 'none' ? 0 : Number.parseFloat(before.height) || 0;
  const cx = box.left + box.width / 2;
  const w = Math.max(box.width, width);
  const h = Math.max(box.height, height);
  return { left: cx - w / 2, right: cx + w / 2, width: w, height: h };
};

const renderBook = (mode: 'grid' | 'list' = 'grid') =>
  render(
    <div style={{ width: mode === 'grid' ? 160 : 358 }}>
      <BookItem
        book={book}
        mode={mode}
        coverFit='crop'
        isSelectMode={false}
        bookSelected={false}
        transferProgress={null}
        handleBookUpload={vi.fn()}
        handleBookDownload={vi.fn()}
        showBookDetailsModal={vi.fn()}
        showTimeRemaining={false}
      />
    </div>,
  );

describe("the actions under a book's title", () => {
  // A phone grid has no buttons under the title (#8822), so these run wider.
  it('offers Show Book Details and no cloud upload button', async () => {
    await page.viewport(1024, 768);
    renderBook();
    expect(screen.queryByRole('button', { name: 'Upload Book' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show Book Details' })).toBeTruthy();
  });

  it('gives the remaining action a 44px hit area', async () => {
    await page.viewport(1024, 768);
    renderBook();
    const details = hitArea(screen.getByRole('button', { name: 'Show Book Details' }));

    expect(details.width).toBeGreaterThanOrEqual(44);
    expect(details.height).toBeGreaterThanOrEqual(44);
  });

  it('keeps the whole 44px targets inside a list row on a phone', () => {
    renderBook('list');
    for (const name of ['Show Book Details']) {
      const button = screen.getByRole('button', { name });
      const area = hitArea(button);
      const box = button.getBoundingClientRect();
      const top = box.top + box.height / 2 - area.height / 2;
      for (let ancestor = button.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        const edge = ancestor.getBoundingClientRect();
        if (style.overflowX !== 'visible') {
          expect(area.right, `${name} end`).toBeLessThanOrEqual(edge.right + 0.5);
        }
        if (style.overflowY !== 'visible') {
          expect(top + area.height, `${name} bottom`).toBeLessThanOrEqual(edge.bottom + 0.5);
        }
      }
    }
  });

  it.each([
    [390, 358],
    [1024, 900],
  ])('keeps a long unbroken title and many tags inside a list row at %ipx', async (viewport, width) => {
    await page.viewport(viewport, 800);
    const long = {
      ...book,
      title: 'M'.repeat(200),
      tags: Array.from({ length: 20 }, (_, i) => `tag${i}`),
    };
    const { container } = render(
      <div style={{ width }}>
        <BookItem
          book={long}
          mode='list'
          coverFit='crop'
          isSelectMode={false}
          bookSelected={false}
          transferProgress={null}
          handleBookUpload={vi.fn()}
          handleBookDownload={vi.fn()}
          showBookDetailsModal={vi.fn()}
          showTimeRemaining={false}
        />
      </div>,
    );
    const edge = container.firstElementChild!.getBoundingClientRect().right + 0.5;
    const title = screen.getByRole('heading', { name: long.title });
    expect(
      container.querySelector('.book-item')!.getBoundingClientRect().right,
    ).toBeLessThanOrEqual(edge);
    expect(title.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
  });

  // The row no longer clips, so its status line has to fit: an On hold book
  // with a page count at an iPad Slide Over width pushed the icons past the
  // row and scrolled the shelf sideways.
  it("keeps an On hold book's status, page count and icons inside a list row at 320px", async () => {
    await page.viewport(320, 800);
    const { container } = render(
      <div style={{ width: 288 }}>
        <BookItem
          book={{ ...book, readingStatus: 'abandoned', progress: [45, 1234] }}
          mode='list'
          coverFit='crop'
          isSelectMode={false}
          bookSelected={false}
          transferProgress={null}
          handleBookUpload={vi.fn()}
          handleBookDownload={vi.fn()}
          showBookDetailsModal={vi.fn()}
          showTimeRemaining={false}
          pageCount={1234}
        />
      </div>,
    );
    const details = screen.getByRole('button', { name: 'Show Book Details' });
    const edge = container.firstElementChild!.getBoundingClientRect().right + 0.5;
    expect(details.getBoundingClientRect().right, 'Show Book Details end').toBeLessThanOrEqual(
      edge,
    );
  });
});
