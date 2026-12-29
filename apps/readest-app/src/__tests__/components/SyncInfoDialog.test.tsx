// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { SystemSettings } from '@/types/settings';
import { useSettingsStore } from '@/store/settingsStore';
import { useFileSyncStore } from '@/store/fileSyncStore';

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/components/Dialog', () => ({
  default: ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) =>
    isOpen ? <div role='dialog'>{children}</div> : null,
}));

import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import SyncInfoDialog from '@/app/reader/components/SyncInfoDialog';

const metadata = { title: 'My Book', author: 'Jane Doe', language: 'en' };

const renderDialog = () =>
  render(
    <SyncInfoDialog
      isOpen
      bookKey='h1-view1'
      metadata={metadata}
      storedMetaHash='hash-1'
      onClose={vi.fn()}
    />,
  );

afterEach(() => {
  cleanup();
  useFileSyncStore.setState({ byKind: {}, activeKind: null, lastErrorByKind: {} });
});

describe('SyncInfoDialog WebDAV status', () => {
  test('shows metadata fingerprint fields and the WebDAV sync time', () => {
    useSettingsStore.setState({
      settings: {
        webdav: {
          enabled: true,
          serverUrl: 'https://dav',
          username: 'u',
          password: 'p',
          rootPath: '/',
        },
        lastSyncedAt: 1,
      } as unknown as SystemSettings,
    } as never);
    useSettingsStore.setState({
      settings: {
        version: 1,
        webdav: {
          enabled: true,
          serverUrl: 'https://dav',
          username: 'u',
          password: 'p',
          rootPath: '/',
          lastSyncedAt: 1_700_000_000_000,
        },
      } as unknown as SystemSettings,
    } as never);
    renderDialog();
    expect(screen.getByText('Book Fingerprint')).toBeTruthy();
    expect(screen.getByText('hash-1')).toBeTruthy();
    expect(screen.getByText('Last Synced')).toBeTruthy();
    expect(screen.queryByText('Never synced')).toBeNull();
  });

  test('shows Syncing… while a sync runs', () => {
    useSettingsStore.setState({
      settings: {
        version: 1,
        webdav: {
          enabled: true,
          serverUrl: 'https://dav',
          username: 'u',
          password: 'p',
          rootPath: '/',
        },
      } as unknown as SystemSettings,
    } as never);
    useFileSyncStore.setState({ byKind: { webdav: { isSyncing: true } } } as never);
    renderDialog();
    expect(screen.getByText('Syncing…')).toBeTruthy();
  });

  test('shows Never synced without a WebDAV timestamp and Sync failed on error', () => {
    useSettingsStore.setState({
      settings: {
        version: 1,
        webdav: { enabled: false, serverUrl: '', username: '', password: '', rootPath: '/' },
      } as unknown as SystemSettings,
    } as never);
    const view = renderDialog();
    expect(screen.getByText('Never synced')).toBeTruthy();
    cleanup();

    useFileSyncStore.setState({ lastErrorByKind: { webdav: 'boom' } } as never);
    view.unmount();
    renderDialog();
    expect(screen.getByText('Sync failed')).toBeTruthy();
  });
});

test('restores a specific prior page in the current book', async () => {
  const goTo = vi.fn().mockResolvedValue(undefined);
  const location = 'epubcfi(/6/8!/4,/2,/4)';
  const saved = vi.spyOn(useBookDataStore.getState(), 'getConfig').mockReturnValue({
    updatedAt: 2,
    positionHistory: [{ location, chapter: 'Chapter 3', at: 1 }],
  });
  const views = vi
    .spyOn(useReaderStore.getState(), 'getView')
    .mockImplementation((key) => (key === 'h1-view1' ? ({ goTo } as never) : null));
  try {
    renderDialog();
    fireEvent.click(screen.getByText('Chapter 3'));
    await waitFor(() => expect(goTo).toHaveBeenCalledWith(location));
  } finally {
    saved.mockRestore();
    views.mockRestore();
  }
});
