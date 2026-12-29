// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  stat: vi.fn(),
  isTauriAppPlatform: vi.fn(() => false),
  isIOSApp: false,
  isLinuxApp: false,
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/plugin-fs', () => ({ stat: mocks.stat }));

vi.mock('@/services/environment', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/environment')>();
  return {
    ...actual,
    isTauriAppPlatform: mocks.isTauriAppPlatform,
    getInitializedAppService: () => ({ isIOSApp: mocks.isIOSApp, isLinuxApp: mocks.isLinuxApp }),
  };
});

import { getLocalMediaUrl, getMediaFileUrl } from '@/services/audiobook/mediaProxy';

describe('Linux AAC playback (#7084)', () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.isTauriAppPlatform.mockReturnValue(true);
    mocks.isIOSApp = false;
    mocks.isLinuxApp = true;
  });

  afterEach(() => {
    mocks.isLinuxApp = false;
  });

  it('preserves the original byte stream for HTML audio callers on Linux', async () => {
    mocks.invoke.mockResolvedValue('http://127.0.0.1:5/s/file/raw');
    await getMediaFileUrl('/books/book.epub', 100, 600, 'audio/mp4');
    expect(mocks.invoke).toHaveBeenCalledWith('get_media_file_url', {
      path: '/books/book.epub',
      start: 100,
      end: 600,
      contentType: 'audio/mp4',
    });
  });
});

describe('getLocalMediaUrl (#6848)', () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.stat.mockReset();
    mocks.isTauriAppPlatform.mockReturnValue(true);
    mocks.isIOSApp = false;
  });

  it('registers the whole file as one window, so a long recording streams past 1 MB', async () => {
    mocks.stat.mockResolvedValue({ size: 285_530_804 });
    mocks.invoke.mockResolvedValue('http://127.0.0.1:5/s/file/abc');

    await expect(getLocalMediaUrl('/books/h/audiobook/big.m4a', 'audio/mp4')).resolves.toBe(
      'http://127.0.0.1:5/s/file/abc',
    );
    expect(mocks.stat).toHaveBeenCalledWith('/books/h/audiobook/big.m4a');
    expect(mocks.invoke).toHaveBeenCalledWith('get_media_file_url', {
      path: '/books/h/audiobook/big.m4a',
      start: 0,
      end: 285_530_804,
      contentType: 'audio/mp4',
    });
  });

  it('returns null when the file cannot be read, so the caller keeps its own URL', async () => {
    mocks.stat.mockRejectedValue(new Error('forbidden path'));

    await expect(getLocalMediaUrl('/elsewhere/a.mp3', 'audio/mpeg')).resolves.toBeNull();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});
