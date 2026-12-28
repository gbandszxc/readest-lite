// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_SYSTEM_SETTINGS, DEFAULT_WEBDAV_SETTINGS } from '@/services/constants';
import type { SystemSettings } from '@/types/settings';

const createProviderMock = vi.hoisted(() => vi.fn());
vi.mock('@/services/sync/file/providerRegistry', () => ({
  createFileSyncProvider: createProviderMock,
}));

import {
  getBookDataDestinations,
  hasBookDataDestination,
} from '@/services/sync/bookData/destinationsFor';
import { useSettingsStore } from '@/store/settingsStore';

const settings = (enabled: boolean): SystemSettings =>
  ({
    ...DEFAULT_SYSTEM_SETTINGS,
    webdav: { ...DEFAULT_WEBDAV_SETTINGS, enabled },
  }) as SystemSettings;

beforeEach(() => {
  createProviderMock.mockReset().mockResolvedValue({ rootPath: '/' });
  useSettingsStore.setState({ settings: settings(false) });
});

describe('WebDAV book data destinations', () => {
  test('returns WebDAV when enabled and provider can be built', async () => {
    useSettingsStore.setState({ settings: settings(true) });
    expect((await getBookDataDestinations({} as never, 'h')).map((d) => d.id)).toEqual(['webdav']);
    expect(hasBookDataDestination('h')).toBe(true);
  });

  test('returns none when disabled or provider cannot be built', async () => {
    expect(await getBookDataDestinations({} as never, 'h')).toEqual([]);
    expect(hasBookDataDestination('h')).toBe(false);

    useSettingsStore.setState({ settings: settings(true) });
    createProviderMock.mockResolvedValueOnce(null);
    expect(await getBookDataDestinations({} as never, 'h')).toEqual([]);
    expect(hasBookDataDestination('h')).toBe(true);
  });
});
