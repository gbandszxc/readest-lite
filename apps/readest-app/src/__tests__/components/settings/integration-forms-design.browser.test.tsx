/**
 * Readwise, WebDAV and Audiobookshelf follow DESIGN.md (#8575): their text
 * inputs take the settings cascade's 16px on phones, and Readwise lays its
 * rows out as the standard boxed list.
 */
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';

import '@/styles/globals.css';

const h = vi.hoisted(() => {
  const settings: Record<string, unknown> = {};
  const store = { settings, setSettings: () => {}, saveSettings: async () => {} };
  const useSettingsStore = Object.assign(
    (selector?: (state: typeof store) => unknown) => (selector ? selector(store) : store),
    { getState: () => store },
  );
  const absState = {
    servers: [] as Record<string, unknown>[],
    updateServer: () => {},
    removeServer: () => {},
  };
  const useABSServerStore = Object.assign(
    (selector: (state: typeof absState) => unknown) => selector(absState),
    { getState: () => absState },
  );
  const libraryState = { library: [], setLibrary: () => {} };
  const useLibraryStore = Object.assign(
    (selector: (state: typeof libraryState) => unknown) => selector(libraryState),
    { getState: () => libraryState },
  );
  return { settings, useSettingsStore, absState, useABSServerStore, useLibraryStore };
});

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (value: string) => value }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: {}, envConfig: { getAppService: async () => ({}) } }),
}));
vi.mock('@/store/settingsStore', () => ({ useSettingsStore: h.useSettingsStore }));
vi.mock('@/store/absServerStore', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useABSServerStore: h.useABSServerStore,
}));
vi.mock('@/store/libraryStore', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useLibraryStore: h.useLibraryStore,
}));
vi.mock('@/services/audiobookshelf/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ABSClient: class {
    async getLibraries() {
      return [];
    }
  },
}));

const { default: ReadwiseForm } = await import('@/components/settings/integrations/ReadwiseForm');
const { default: WebDAVForm } = await import('@/components/settings/integrations/WebDAVForm');
const { default: ABSForm } = await import('@/components/settings/integrations/ABSForm');
const { BoxedList, SettingsRow, SettingsSelect, SettingsSwitchRow } = await import(
  '@/components/settings/primitives'
);

const absServer = { id: 'abs-1', name: 'Home', url: 'http://abs.local:13378' };

const setSettings = (next: Record<string, unknown>) => {
  for (const key of Object.keys(h.settings)) delete h.settings[key];
  Object.assign(h.settings, next);
};

afterEach(() => {
  cleanup();
  h.absState.servers = [];
});

const inputViews: [string, number, () => Promise<HTMLElement>][] = [
  [
    'Readwise sign-in',
    2,
    async () => {
      setSettings({});
      return render(<ReadwiseForm onBack={() => {}} />).container;
    },
  ],
  [
    'WebDAV sign-in',
    4,
    async () => {
      setSettings({});
      return render(<WebDAVForm />).container;
    },
  ],
  [
    'Audiobookshelf add server',
    3,
    async () => {
      setSettings({});
      return render(<ABSForm onBack={() => {}} />).container;
    },
  ],
  [
    'Audiobookshelf server',
    2,
    async () => {
      setSettings({});
      h.absState.servers = [absServer];
      const view = render(<ABSForm onBack={() => {}} />);
      await userEvent.click(await view.findByText('Home'));
      await view.findByText('All Servers');
      return view.container;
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

const rowGeometry = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('.card .min-h-14')].map((row) => {
    const card = row.closest('.card')!.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    return { start: box.left - card.left, height: box.height };
  });

const inWidth = (children: ReactNode) => <div style={{ width: 600 }}>{children}</div>;

describe('settings card', () => {
  test('Readwise: lays its rows out as the standard boxed list', async () => {
    await page.viewport(1024, 768);
    setSettings({
      readwise: {
        enabled: true,
        accessToken: 'tok',
        includeCoverImage: true,
        baseUrl: 'https://readwise.example.com',
        lastSyncedAt: 0,
      },
    });
    const form = render(inWidth(<ReadwiseForm onBack={() => {}} />));
    const reference = render(
      inWidth(
        <BoxedList>
          <SettingsSwitchRow label='Sync Enabled' checked onChange={() => {}} />
          <SettingsSwitchRow label='Include Book Cover' checked onChange={() => {}} />
          <SettingsRow label='Custom URL'>
            <span>https://readwise.example.com</span>
          </SettingsRow>
        </BoxedList>,
      ),
    );
    const rows = rowGeometry(form.container);
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(rowGeometry(reference.container));
  });
});
