import type { ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SystemSettings } from '@/types/settings';
import WebSourcesDialog from '@/app/library/components/WebSourcesDialog';
import WatchedFoldersPane from '@/app/library/components/WatchedFoldersPane';
import { DropdownProvider } from '@/context/DropdownContext';
import { useSettingsStore } from '@/store/settingsStore';

const mocks = vi.hoisted(() => ({
  // One object for every render: FailedDownloadsDialog reloads on a new appService.
  env: { envConfig: {}, appService: { isOnlineCatalogsAccessible: true, isEink: false } },
}));

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (text: string) => text }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => mocks.env }));
vi.mock('@/components/CachedImage', () => ({ CachedImage: () => null }));
vi.mock('@/components/Dialog', () => ({
  default: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) =>
    isOpen ? <div>{children}</div> : null,
}));
vi.mock('@/services/webBrowser/webBrowser', () => ({ openWebBrowser: vi.fn() }));
vi.mock('@/services/webBrowser/webBrowserOptions', () => ({
  getWebBrowserOptions: () => ({ labels: {} }),
}));
await import('@/styles/globals.css');

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('dir');
});

const seedSettings = (settings: Partial<SystemSettings>) => {
  useSettingsStore.setState({
    settings: settings as SystemSettings,
    setSettings: vi.fn(),
    saveSettings: vi.fn(),
  } as unknown as ReturnType<typeof useSettingsStore.getState>);
};

// The UI direction sits on <html>, as in the app, so portaled dialogs get it too.
const renderIn = (dir: 'ltr' | 'rtl', width: number, node: ReactNode) => {
  document.documentElement.dir = dir;
  return render(
    <DropdownProvider>
      <div style={{ width }}>{node}</div>
    </DropdownProvider>,
  );
};

const noop = () => {};

// Each renders a component that shows `name` on a single cut-off line.
const surfaces: Record<string, (dir: 'ltr' | 'rtl', name: string) => Promise<void>> = {
  'web source': async (dir, name) => {
    seedSettings({ webSources: [{ id: 's1', name, url: 'https://example.com/a/long/path' }] });
    renderIn(dir, 360, <WebSourcesDialog isOpen onClose={noop} onClip={async () => {}} />);
  },
  'watched folder': async (dir, name) => {
    renderIn(
      dir,
      360,
      <WatchedFoldersPane
        folders={[{ path: `/home/reader/Books/${name}`, flatten: false }]}
        onBack={noop}
        onUnwatch={noop}
        onSetFlatten={noop}
      />,
    );
  },
};

const LONG = {
  rtl: 'Standard Ebooks Catalog of Public Domain Classics and Rare Editions',
  // Keep the catalog header overflowing even with narrow Arabic fallback fonts.
  ltr: 'فهرس الكتب الإلكترونية المجانية للأعمال الكلاسيكية والطبعات النادرة من مختلف أنحاء العالم ضمن مجموعة مختارة للقراء والباحثين',
};

const textBox = (line: HTMLElement, end?: number) => {
  const range = document.createRange();
  range.setStart(line.firstChild!, 0);
  range.setEnd(line.firstChild!, end ?? line.firstChild!.textContent!.length);
  return range.getBoundingClientRect();
};

// A name in the other script than the UI's is cut at its own end, as library
// titles are (#8325), so its first character stays on screen.
describe('single-line names in the other script', () => {
  for (const [surface, show] of Object.entries(surfaces)) {
    it.each([
      'rtl',
      'ltr',
    ] as const)(`keeps the start of a ${surface} visible in a %s UI`, async (dir) => {
      await page.viewport(390, 844);
      await show(dir, LONG[dir]);
      const line = await screen.findByText(LONG[dir]);
      const first = textBox(line, 1);
      const box = line.getBoundingClientRect();

      expect(line.scrollWidth).toBeGreaterThan(line.clientWidth);
      expect(first.left).toBeGreaterThanOrEqual(box.left - 0.5);
      expect(first.right).toBeLessThanOrEqual(box.right + 0.5);
    });
  }

  // These lines are wider than a short name, so it must still line up with the UI.
  it.each(
    Object.keys(surfaces).flatMap((surface) => [
      [surface, 'rtl', 'Feedbooks', 'right'],
      [surface, 'ltr', 'الأمواج', 'left'],
    ]) as [string, 'ltr' | 'rtl', string, 'left' | 'right'][],
  )('aligns a short %s with a %s UI', async (surface, dir, name, side) => {
    await page.viewport(390, 844);
    await surfaces[surface]!(dir, name);
    const line = await screen.findByText(name);
    const text = textBox(line);
    const box = line.getBoundingClientRect();

    expect(text.width).toBeLessThan(box.width - 40);
    expect(text[side]).toBeCloseTo(box[side], 0);
  });
});
