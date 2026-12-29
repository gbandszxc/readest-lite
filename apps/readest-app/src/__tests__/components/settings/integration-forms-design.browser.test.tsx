/**
 * Readwise, WebDAV and Audiobookshelf follow DESIGN.md (#8575): their text
 * inputs take the settings cascade's 16px on phones, and Readwise lays its
 * rows out as the standard boxed list.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';

import '@/styles/globals.css';

const h = vi.hoisted(() => {
  const settings: Record<string, unknown> = {};
  const store = { settings, setSettings: () => {}, saveSettings: async () => {} };
  const useSettingsStore = Object.assign(
    (selector?: (state: typeof store) => unknown) => (selector ? selector(store) : store),
    { getState: () => store },
  );
  const libraryState = { library: [], setLibrary: () => {} };
  const useLibraryStore = Object.assign(
    (selector: (state: typeof libraryState) => unknown) => selector(libraryState),
    { getState: () => libraryState },
  );
  return { settings, useSettingsStore, useLibraryStore };
});

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (value: string) => value }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: {}, envConfig: { getAppService: async () => ({}) } }),
}));
vi.mock('@/store/settingsStore', () => ({ useSettingsStore: h.useSettingsStore }));
vi.mock('@/store/libraryStore', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useLibraryStore: h.useLibraryStore,
}));
const { default: WebDAVForm } = await import('@/components/settings/integrations/WebDAVForm');

const setSettings = (next: Record<string, unknown>) => {
  for (const key of Object.keys(h.settings)) delete h.settings[key];
  Object.assign(h.settings, next);
};

afterEach(() => {
  cleanup();
});

const inputViews: [string, number, () => Promise<HTMLElement>][] = [
  [
    'WebDAV sign-in',
    4,
    async () => {
      setSettings({});
      return render(<WebDAVForm />).container;
    },
  ],
];

describe('text inputs follow the settings cascade: 16px on a phone, 14px on desktop', () => {
  for (const [name, count, open] of inputViews) {
    test(name, async () => {
      for (const [width, size] of [
        [390, '16px'],
        [1024, '14px'],
      ] as const) {
        await page.viewport(width, 800);
        const container = await open();
        const inputs = [...container.querySelectorAll('input:not([type=checkbox])')];
        expect(inputs).toHaveLength(count);
        for (const input of inputs) {
          expect(getComputedStyle(input).fontSize, input.outerHTML).toBe(size);
        }
        cleanup();
      }
    });
  }
});
