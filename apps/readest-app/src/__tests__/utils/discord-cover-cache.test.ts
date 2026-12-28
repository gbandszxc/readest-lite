// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';

// Discord Rich Presence is local to the desktop app: it sends the open book's
// title and author and carries no external cover URL (Readest Cloud's cover
// bucket was removed with the cloud sync stack).
const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...a: unknown[]) => invokeMock(...a),
}));

import { clearDiscordPresence, updateDiscordPresence } from '@/utils/discord';

const BOOK = {
  hash: 'bookhash1234',
  title: 'Lord of the Flies',
  author: 'William Golding',
  coverHash: 'coverhashabcd',
} as Book;

const makeAppService = (isDesktopApp = true) => ({ isDesktopApp }) as unknown as AppService;

beforeEach(() => {
  invokeMock.mockReset().mockResolvedValue(undefined);
});

describe('Discord presence', () => {
  it('sends the open book without an external cover URL on desktop', async () => {
    await updateDiscordPresence(BOOK, 1234, makeAppService());

    expect(invokeMock).toHaveBeenCalledWith('update_book_presence', {
      presence: {
        bookHash: 'bookhash1234',
        title: 'Lord of the Flies',
        author: 'William Golding',
        coverUrl: null,
        sessionStart: 1234,
      },
    });
  });

  it('omits an empty author', async () => {
    await updateDiscordPresence({ ...BOOK, author: '' } as Book, 1, makeAppService());

    expect(invokeMock).toHaveBeenCalledWith('update_book_presence', {
      presence: expect.objectContaining({ author: null }),
    });
  });

  it('does nothing outside the desktop app', async () => {
    await updateDiscordPresence(BOOK, 1, makeAppService(false));
    await clearDiscordPresence(makeAppService(false));

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('clears presence on desktop', async () => {
    await clearDiscordPresence(makeAppService());

    expect(invokeMock).toHaveBeenCalledWith('clear_book_presence');
  });
});
