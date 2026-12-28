import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { page } from 'vitest/browser';
import type { Book } from '@/types/book';
import BookItem from '@/app/library/components/BookItem';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: null }) }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (text: string) => text }));
vi.mock('@/hooks/useMedianPageDurationSecs', () => ({
  useMedianPageDurationSecs: () => undefined,
}));
vi.mock('@/components/BookCover', () => ({ default: () => null }));
await import('@/styles/globals.css');

afterEach(() => {
  cleanup();
});

const book: Book = {
  hash: 'local-only',
  title: 'This Side of Paradise',
  author: 'F. Scott Fitzgerald',
  format: 'EPUB',
  createdAt: 1,
  updatedAt: 1,
};

const renderBook = (props: Partial<Book> = {}, isSelectMode = false, coverOnly = false) =>
  render(
    <div style={{ width: 110 }}>
      <BookItem
        book={{ ...book, ...props }}
        mode='grid'
        coverFit='crop'
        isSelectMode={isSelectMode}
        coverOnly={coverOnly}
        bookSelected={false}
        transferProgress={null}
        handleBookUpload={vi.fn()}
        handleBookDownload={vi.fn()}
        showBookDetailsModal={vi.fn()}
        showTimeRemaining={false}
      />
    </div>,
  );

const textBlock = (container: HTMLElement) =>
  container.querySelector('.book-item')!.lastElementChild as HTMLElement;

// #8822: on a phone the grid card gives its title the line the two small
// buttons used. Book Details stays in long press and the select bar.
describe('a book card in a phone grid', () => {
  it('shows no cloud badge or cloud action on the cover', async () => {
    await page.viewport(390, 844);
    renderBook();

    expect(screen.queryByRole('button', { name: 'Show Book Details' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload Book' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download Book' })).toBeNull();
    expect(screen.queryByTitle(/^Only /)).toBeNull();
  });

  it('leaves the corner to the selection mark in select mode', async () => {
    await page.viewport(390, 844);
    renderBook({}, true);

    expect(screen.queryByTitle(/^Only /)).toBeNull();
  });

  it('keeps Cover Only free of the badge', async () => {
    await page.viewport(390, 844);
    renderBook({}, false, true);

    expect(screen.queryByTitle(/^Only /)).toBeNull();
  });

  // An Audiobookshelf ebook streams from its server; once downloaded for
  // offline use its row shows the pin.
  const absEbook: Partial<Book> = {
    format: 'ABS',
    metadata: { title: book.title, author: book.author, absMediaType: 'ebook' },
  } as Partial<Book>;

  it("shows an unread Audiobookshelf ebook's offline pin", async () => {
    await page.viewport(390, 844);
    renderBook({ ...absEbook, absDownloadedAt: 1 });

    expect(screen.getByLabelText('Available Offline').checkVisibility()).toBe(true);
  });

  it('keeps covers in one row level whatever the title and the row under it', async () => {
    await page.viewport(390, 844);
    const { container } = render(
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 110px)' }}>
        {[
          { ...book, hash: 'a', title: 'Emma' },
          { ...book, hash: 'b', title: "A Room of One's Own and Three Guineas" },
          { ...book, hash: 'c', title: 'Emma', progress: [12, 300] as [number, number] },
        ].map((item) => (
          <BookItem
            key={item.hash}
            book={item}
            mode='grid'
            coverFit='crop'
            isSelectMode={false}
            bookSelected={false}
            transferProgress={null}
            handleBookUpload={vi.fn()}
            handleBookDownload={vi.fn()}
            showBookDetailsModal={vi.fn()}
            showTimeRemaining={false}
          />
        ))}
      </div>,
    );
    const covers = [...container.querySelectorAll('.bookitem-main')].map(
      (cover) => cover.getBoundingClientRect().bottom,
    );
    expect(covers[1]).toBe(covers[0]);
    expect(covers[2]).toBe(covers[0]);
  });

  // Only the lines a card uses: no empty second title line or empty row, so
  // more books fit on a phone screen.
  it.each([
    ['a one-line title', 'Hamlet', undefined, 1, false],
    ['a two-line title', "A Room of One's Own and Three Guineas", undefined, 2, false],
    ['a one-line title with progress', 'Hamlet', [12, 300] as [number, number], 1, true],
  ])('sizes the text under the cover to %s', async (_label, title, progress, lines, row) => {
    await page.viewport(390, 844);
    const { container } = renderBook({ title, progress });
    const block = textBlock(container);
    const heading = screen.getByRole('heading', { name: title });
    const lineHeight = parseFloat(getComputedStyle(heading).lineHeight);
    const rowHeight = row ? (block.lastElementChild as HTMLElement).offsetHeight : 0;

    if (row) expect(rowHeight).toBeGreaterThan(0);
    expect(block.offsetHeight).toBeCloseTo(
      parseFloat(getComputedStyle(block).paddingTop) + lines * lineHeight + rowHeight,
      0,
    );
  });

  it('hides the row under the title when it has nothing to show', async () => {
    await page.viewport(390, 844);
    const { container } = renderBook();
    const row = textBlock(container).lastElementChild as HTMLElement;

    expect(getComputedStyle(row).display).toBe('none');
  });

  // The row shows exactly when ReadingProgress has something in it: an unread
  // book has no Unread badge, so without a page count its row stays hidden.
  it.each([
    ['an unread book', { readingStatus: 'unread' }, undefined, false],
    ['an unread book with a page count', { readingStatus: 'unread' }, 320, true],
    ['a book with no page total', { progress: [0, 0] }, undefined, false],
    ['a book in progress', { progress: [12, 300] }, undefined, true],
    ['an On hold book', { readingStatus: 'abandoned' }, undefined, true],
    ['a finished book', { readingStatus: 'finished' }, undefined, true],
  ] as [
    string,
    Partial<Book>,
    number | undefined,
    boolean,
  ][])('shows the row for %s only when it has text', async (_label, props, pageCount, visible) => {
    await page.viewport(390, 844);
    const { container } = render(
      <div style={{ width: 110 }}>
        <BookItem
          book={{ ...book, ...props }}
          mode='grid'
          coverFit='crop'
          isSelectMode={false}
          bookSelected={false}
          transferProgress={null}
          handleBookUpload={vi.fn()}
          handleBookDownload={vi.fn()}
          showBookDetailsModal={vi.fn()}
          showTimeRemaining={false}
          pageCount={pageCount}
        />
      </div>,
    );
    const row = textBlock(container).lastElementChild as HTMLElement;

    expect(row.textContent!.trim() !== '', 'row text').toBe(visible);
    expect(row.checkVisibility(), 'row shown').toBe(visible);
  });

  it('keeps Show Book Details and no cloud badge on a tablet', async () => {
    await page.viewport(768, 1024);
    renderBook();

    expect(screen.getByRole('button', { name: 'Show Book Details' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Upload Book' })).toBeNull();
    expect(screen.queryByTitle(/^Only /)).toBeNull();
  });
});
