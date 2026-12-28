// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LibraryEmptyState from '@/app/library/components/LibraryEmptyState';
import { useSettingsStore } from '@/store/settingsStore';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: Record<string, string | number>) => {
    if (!options) return key;
    return key.replace(/{{(\w+)}}/g, (_match, name) => String(options[name] ?? ''));
  },
}));

const useEnvMock = vi.fn();
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => useEnvMock(),
}));

afterEach(() => {
  cleanup();
  useEnvMock.mockReset();
  useSettingsStore.setState({
    requestedPanel: null,
    requestedSubPage: null,
    isSettingsDialogOpen: false,
  });
});

describe('LibraryEmptyState', () => {
  it('renders title, desktop description, import and WebDAV CTAs', () => {
    useEnvMock.mockReturnValue({ appService: { isMobile: false } });
    render(<LibraryEmptyState onImport={vi.fn()} />);

    expect(screen.getByRole('heading', { name: 'Start your library' })).toBeTruthy();
    expect(screen.getByText(/drop a book anywhere on this window/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import Books' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Configure WebDAV' })).toBeTruthy();
    expect(screen.queryByText('Sign in to sync your library')).toBeNull();
  });

  it('renders mobile description (no drag-drop language) when appService.isMobile', () => {
    useEnvMock.mockReturnValue({ appService: { isMobile: true } });
    render(<LibraryEmptyState onImport={vi.fn()} />);

    expect(screen.getByText(/pick a book from your device/i)).toBeTruthy();
    expect(screen.queryByText(/drop a book anywhere on this window/i)).toBeNull();
  });

  it('opens the WebDAV settings sub-page from the configure button', () => {
    useEnvMock.mockReturnValue({ appService: { isMobile: false } });
    render(<LibraryEmptyState onImport={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Configure WebDAV' }));
    expect(useSettingsStore.getState().requestedPanel).toBe('Integrations');
    expect(useSettingsStore.getState().requestedSubPage).toBe('webdav');
    expect(useSettingsStore.getState().isSettingsDialogOpen).toBe(true);
  });

  it('calls onImport when the Import Books button is clicked', () => {
    useEnvMock.mockReturnValue({ appService: { isMobile: false } });
    const handleImport = vi.fn();
    render(<LibraryEmptyState onImport={handleImport} />);

    fireEvent.click(screen.getByRole('button', { name: 'Import Books' }));

    expect(handleImport).toHaveBeenCalledTimes(1);
  });
});
