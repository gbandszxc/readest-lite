// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = { status: vi.fn(), graphql: vi.fn() };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

// The off switch is remembered per page load, so each test gets a new one.
const newClient = async () => {
  vi.resetModules();
  const { AniListClient } = await import('@/services/anilist/AniListClient');
  return new AniListClient('token');
};

beforeEach(() => {
  h.status.mockReset().mockImplementation(async () => json({ enabled: true }));
  h.graphql.mockReset().mockImplementation(async () => json({ data: { Viewer: { name: 'me' } } }));
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    url === 'https://graphql.anilist.co' ? h.graphql(init) : h.status(url),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('searchManga', () => {
  const media = (id: number, isAdult: boolean) => ({
    id,
    isAdult,
    title: { userPreferred: `Manga ${id}` },
    startDate: { year: id === 1 ? 2005 : null },
    coverImage: { medium: 'https://s4.anilist.co/1.jpg' },
    staff: { nodes: id === 1 ? [{ name: { userPreferred: 'Makoto Yukimura' } }] : [] },
  });
  const search = async (displayAdultContent: boolean | null) => {
    h.graphql.mockImplementation(async () =>
      json({
        data: {
          Viewer: { options: { displayAdultContent } },
          Page: { media: [media(1, false), media(2, true)] },
        },
      }),
    );
    return (await newClient()).searchManga('Manga');
  };

  it('names the author and year, as far as AniList knows them', async () => {
    expect(await search(true)).toEqual([
      {
        id: 1,
        title: 'Manga 1',
        details: 'Makoto Yukimura · 2005',
        coverUrl: 'https://s4.anilist.co/1.jpg',
      },
      expect.objectContaining({ id: 2, details: '' }),
    ]);
  });

  it.each([
    [false],
    [null],
  ])('leaves out adult manga for an account that hides them (%s)', async (displayAdultContent) => {
    expect((await search(displayAdultContent)).map(({ id }) => id)).toEqual([1]);
  });
});

it.each([
  [400, 'Invalid token', 'Sign-in expired'],
  [401, 'Unauthorized.', 'Sign-in expired'],
  [404, 'Not Found.', 'no longer on AniList'],
  [429, 'Too Many Requests.', 'Try again in a minute'],
  [400, 'validation', 'validation'],
  [502, undefined, 'HTTP 502'],
])('a %i answer "%s" reads as "%s"', async (status, message, expected) => {
  h.graphql.mockImplementation(async () =>
    message ? json({ data: null, errors: [{ message }] }, status) : new Response('', { status }),
  );
  await expect((await newClient()).getUsername()).rejects.toThrow(expected);
});
