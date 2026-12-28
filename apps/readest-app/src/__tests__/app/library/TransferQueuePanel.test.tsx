import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { transferManager } from '@/services/transferManager';
import { useTransferStore } from '@/store/transferStore';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (text: string) => text,
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: null }),
}));

const { default: TransferQueuePanel } = await import('@/app/library/components/TransferQueuePanel');

const localOnlyBook: Book = {
  hash: 'book-1',
  format: 'EPUB',
  title: 'Title',
  author: 'Author',
  createdAt: 1000,
  updatedAt: 1000,
  downloadedAt: 1000,
};

const withSettings = (overrides: Partial<SystemSettings> = {}) =>
  useSettingsStore.setState({ settings: { version: 1, ...overrides } as SystemSettings });

beforeEach(() => {
  useTransferStore.setState({ transfers: {} });
  useLibraryStore.setState({ getVisibleLibrary: () => [localOnlyBook] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('WebDAV transfer history', () => {
  it('shows the WebDAV provider, file name and failure without unsupported queue controls', () => {
    withSettings();
    const store = useTransferStore.getState();
    const id = store.addFileTransfer('webdav', '/Readest/library.json', 'upload');
    store.setTransferStatus(id, 'failed', 'Offline');
    render(<TransferQueuePanel />);
    expect(screen.getByText('File Transfers')).not.toBeNull();
    expect(screen.getByText('library.json')).not.toBeNull();
    expect(screen.getByText(/WebDAV/)).not.toBeNull();
    expect(screen.getByText('Offline')).not.toBeNull();
    expect(screen.queryByLabelText('Retry')).toBeNull();
    expect(screen.queryByLabelText('Cancel')).toBeNull();
    expect(screen.queryByText('Retry All')).toBeNull();
    fireEvent.click(screen.getByText('Clear Failed'));
    expect(screen.queryByText('library.json')).toBeNull();
  });
});

describe('TransferQueuePanel Download All', () => {
  const cloudOnlyBook: Book = {
    ...localOnlyBook,
    hash: 'book-2',
    downloadedAt: null,
    uploadedAt: 1000,
  };

  it('queues cloud-only books when WebDAV is enabled', () => {
    withSettings({ webdav: { enabled: true } as never });
    useLibraryStore.setState({
      getVisibleLibrary: () => [
        cloudOnlyBook,
        localOnlyBook,
        { ...cloudOnlyBook, downloadedAt: 1000 },
        { ...cloudOnlyBook, hash: 'feed', url: 'feed://subscription' },
      ],
    });
    const queueDownload = vi.spyOn(transferManager, 'queueDownload').mockReturnValue('t-1');

    render(<TransferQueuePanel />);
    expect(screen.queryByLabelText('Upload All')).toBeNull();
    fireEvent.click(screen.getByLabelText('Download All'));

    expect(queueDownload).toHaveBeenCalledExactlyOnceWith(cloudOnlyBook, undefined, true);
  });

  it('is hidden when WebDAV is disabled', () => {
    withSettings({ webdav: { enabled: false } as never });
    useLibraryStore.setState({ getVisibleLibrary: () => [cloudOnlyBook] });
    render(<TransferQueuePanel />);
    expect(screen.queryByLabelText('Download All')).toBeNull();
  });

  // A library-wide download would otherwise toast "Book downloaded" once per
  // book for the whole run (#6418); the panel itself shows the progress.
  it('queues the downloads in the background', () => {
    withSettings({ webdav: { enabled: true } as never });
    useLibraryStore.setState({ getVisibleLibrary: () => [cloudOnlyBook] });
    const queueDownload = vi.spyOn(transferManager, 'queueDownload').mockReturnValue('t-1');

    render(<TransferQueuePanel />);
    fireEvent.click(screen.getByLabelText('Download All'));

    expect(queueDownload).toHaveBeenCalledWith(cloudOnlyBook, undefined, true);
  });
});
