// @vitest-environment happy-dom
import { StrictMode, type FC } from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const { replace, dispatch, exchangeCode, requestTokens } = vi.hoisted(() => ({
  replace: vi.fn(),
  dispatch: vi.fn(),
  exchangeCode: vi.fn(),
  requestTokens: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/hooks/useEnsureSettingsLoaded', () => ({ useEnsureSettingsLoaded: () => true }));
vi.mock('@/utils/event', () => ({ eventDispatcher: { dispatch } }));
vi.mock('@/services/sync/providers/oauth/tokenEndpoint', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/sync/providers/oauth/tokenEndpoint')>()),
  exchangeCode,
  requestTokens,
}));
vi.mock('@/services/neodb', () => ({
  NeoDBClient: class {
    getMe = async () => ({ username: 'reader' });
  },
}));
vi.mock('@/services/anilist', () => ({ connectAniList: async () => {} }));
import { useSettingsStore } from '@/store/settingsStore';
import NeoDBCallback from '@/app/neodb-callback/page';
import AniListCallback from '@/app/anilist-callback/page';

const pages: { name: string; Page: FC; url: string; stash: Record<string, string> }[] = [
  {
    name: '/neodb-callback',
    Page: NeoDBCallback,
    url: '/neodb-callback?code=c1&state=s1',
    stash: {
      neodb_web_oauth_pending: JSON.stringify({
        server: 'https://neodb.example',
        client: { clientId: 'id', clientSecret: 'secret' },
        state: 's1',
        returnPath: '/library',
      }),
    },
  },
  {
    name: '/anilist-callback',
    Page: AniListCallback,
    url: '/anilist-callback#access_token=a&token_type=Bearer&state=s1',
    stash: {
      anilist_web_oauth_pending: JSON.stringify({ state: 's1', returnPath: '/library' }),
    },
  },
];

beforeEach(() => {
  exchangeCode.mockResolvedValue({ accessToken: 'a', refreshToken: 'r', expiresAt: 0 });
  requestTokens.mockResolvedValue({ accessToken: 'a' });
  useSettingsStore.setState({ settings: { version: 1 }, saveSettings: vi.fn() } as never);
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.clearAllMocks();
});

describe.each(pages)('$name', ({ Page, url, stash }) => {
  test('signs in once and returns to the starting page under Strict Mode', async () => {
    for (const [key, value] of Object.entries(stash)) sessionStorage.setItem(key, value);
    window.history.replaceState(null, '', url);
    // Dev runs effects twice. The second run must not read the already
    // cleared stash, fail the sign-in and leave for another page.
    render(
      <StrictMode>
        <Page />
      </StrictMode>,
    );

    await waitFor(() => expect(replace).toHaveBeenCalled());
    // Let a second run finish too, so a late failure can't slip past.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(replace.mock.calls).toEqual([['/library']]);
    expect(dispatch).not.toHaveBeenCalledWith('toast', expect.objectContaining({ type: 'error' }));
  });
});
