import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { BookStats } from '@/types/statistics';
import { eventDispatcher } from '@/utils/event';
import ReadingStatsDialog, {
  setReadingStatsDialogVisible,
} from '@/components/stats/ReadingStatsDialog';
import BookStatsSection from '@/components/stats/BookStatsSection';

// Deleting a book's reading statistics (#7494) from Reading Statistics →
// Statistics by Book, and from the Reading Statistics section of Book Details.

const env = vi.hoisted(() => ({ appService: {}, envConfig: {} }));
const db = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => env }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, p?: Record<string, unknown>) =>
    p ? s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(p[k] ?? '')) : s,
}));
vi.mock('@/services/statistics/statisticsDb', () => ({ StatisticsDb: db }));
vi.mock('@/helpers/settings', () => ({ saveSysSettings: vi.fn() }));

// Each test drives the whole Reading Statistics dialog: its charts, the list
// and a book's page. That takes about a second alone and several times that
// on a busy machine, so give the tests and their waits room.
vi.setConfig({ testTimeout: 15_000 });
configure({ asyncUtilTimeout: 5_000 });

const entry = (md5: string, title: string, seconds: number): BookStats => ({
  md5,
  title,
  authors: 'Author',
  seconds,
  pages: 12,
  lastRead: 1_780_000_000,
});

// A fake StatisticsDb whose books disappear once deleteBook ran for them.
const fakeDb = (books: BookStats[]) => {
  let left = books;
  const deleteBook = vi.fn(async (md5: string) => {
    left = left.filter((b) => b.md5 !== md5);
  });
  const fake = {
    deleteBook,
    getQuarterHourDurations: async () => [],
    getBookQuarterHourDurations: async () => [],
    getReadingSpeedSamples: async () => [],
    getReadingSpeedTotals: async () => [],
    getReadingSpeedQuarters: async () => [],
    getBookReadingSpeeds: async () => [],
    getReadingTotals: vi.fn(async () => ({
      seconds: left.reduce((s, b) => s + b.seconds, 0),
      books: left.length,
      pages: 0,
    })),
    getBookStats: vi.fn(async (md5?: string) => left.filter((b) => !md5 || b.md5 === md5)),
    getBookEvents: async () => [],
  };
  db.open.mockResolvedValue(fake);
  return fake;
};

afterEach(() => cleanup());

const openBooksPage = async () => {
  render(<ReadingStatsDialog />);
  await act(async () => setReadingStatsDialogVisible(true));
  fireEvent.click(await screen.findByRole('button', { name: 'Statistics by Book' }));
};

// An entry's actions are on its own page.
const deleteFromPage = async (row: number) => {
  fireEvent.click(screen.getAllByRole('button', { name: /^Dune/ })[row]!);
  fireEvent.click(await screen.findByRole('button', { name: 'Delete Statistics' }));
};

describe('Statistics by Book', () => {
  it('lists every book with its reading time and deletes one on this device', async () => {
    const fake = fakeDb([entry('a', 'Dune', 12_000), entry('b', 'Dune (old copy)', 600)]);
    await openBooksPage();
    expect(await screen.findByText('Dune')).toBeTruthy();
    expect(screen.getByText(/^3h 20m · /)).toBeTruthy();

    await deleteFromPage(1);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/removed from this device/)).toBeTruthy();
    fireEvent.click(within(alert).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.queryByText('Dune (old copy)')).toBeNull());
    expect(fake.deleteBook).toHaveBeenCalledTimes(1);
    expect(fake.deleteBook).toHaveBeenCalledWith('b');
    // back on the list, read again
    expect(await screen.findByText('Dune')).toBeTruthy();
    // the totals on the main page are read again
    expect(fake.getReadingTotals.mock.calls.length).toBeGreaterThan(1);
  });

  it('deletes several selected books at once (#7812)', async () => {
    const fake = fakeDb([
      entry('a', 'Dune', 600),
      entry('b', 'Dune (copy 1)', 60),
      entry('c', 'Dune (copy 2)', 60),
    ]);
    await openBooksPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Select' }));
    // the rows give way to checkboxes
    expect(screen.queryByRole('button', { name: /^Dune/ })).toBeNull();
    const deleteSelected = screen.getByRole('button', { name: 'Delete' });
    expect((deleteSelected as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /^Dune \(copy 1\)/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^Dune \(copy 2\)/ }));
    expect(screen.getByText('2 selected')).toBeTruthy();

    fireEvent.click(deleteSelected);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Delete the reading statistics of 2 books?')).toBeTruthy();
    fireEvent.click(within(alert).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.queryByText('Dune (copy 1)')).toBeNull());
    expect(fake.deleteBook.mock.calls).toEqual([['b'], ['c']]);
    expect(screen.queryByText('Dune (copy 2)')).toBeNull();
    // back to the list, out of selection
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Dune/ })).toHaveLength(1);
  });

  it('selects every book at once and leaves selection with Cancel', async () => {
    const fake = fakeDb([entry('a', 'Dune', 600), entry('b', 'Emma', 60)]);
    await openBooksPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Select' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select All' }));
    expect(screen.getByText('2 selected')).toBeTruthy();
    expect(screen.getAllByRole('checkbox').every((c) => (c as HTMLInputElement).checked)).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Deselect' }));
    expect(screen.getByText('0 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(fake.deleteBook).not.toHaveBeenCalled();
  });

  it('keeps the book and says so when the deletion fails', async () => {
    const fake = fakeDb([entry('a', 'Dune', 600)]);
    fake.deleteBook.mockRejectedValue(new Error('offline'));
    const toast = vi.spyOn(eventDispatcher, 'dispatch');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openBooksPage();
    await screen.findByText('Dune');
    await deleteFromPage(0);
    fireEvent.click(
      within(await screen.findByRole('alert')).getByRole('button', { name: 'Delete' }),
    );
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith('toast', {
        type: 'error',
        message: 'Failed to delete reading statistics',
      }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Dune')).toBeTruthy();
  });

  it('says the list failed to load rather than that there are no statistics', async () => {
    const fake = fakeDb([entry('a', 'Dune', 600)]);
    fake.getBookStats.mockRejectedValue(new Error('locked'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openBooksPage();
    expect(await screen.findByText('Failed to load reading statistics')).toBeTruthy();
    expect(screen.queryByText('No reading statistics yet')).toBeNull();
  });
});

describe('Book Details: Reading Statistics', () => {
  it('shows the book’s reading time and pages', async () => {
    fakeDb([entry('a', 'Dune', 12_000), entry('b', 'Other', 60)]);
    render(<BookStatsSection book={{ hash: 'a', title: 'Dune', author: 'Author' }} />);
    expect(await screen.findByText('3h 20m')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
  });
});
