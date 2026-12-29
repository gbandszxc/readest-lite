import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Book } from '@/types/book';
import type { AudiobookChapter } from '@/types/audiobook';
import type { AudiobookController } from '@/services/audiobook/AudiobookController';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string) => key,
}));

vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (size: number) => size,
}));

const envConfig = { getAppService: vi.fn() };
const env = { appService: null as { hasWindowBar?: boolean } | null };
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig, appService: env.appService }),
}));

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({ settings: { globalViewSettings: { isEink: false } } }),
}));

vi.mock('@/app/reader/components/tts/TTSScrubber', () => ({
  default: () => <div data-testid='scrubber' />,
}));

const mocks = vi.hoisted(() => ({
  getSessionByHash: vi.fn(() => null as { bookKey: string; controller: unknown } | null),
  sessionListeners: new Set<() => void>(),
}));

vi.mock('@/services/tts/TTSSessionManager', () => ({
  TTS_STOP_AT_CHAPTER_END: -1,
  ttsSessionManager: {
    getSessionByHash: mocks.getSessionByHash,
    getStopAtChapterEnd: () => false,
    getSleepTimer: () => null,
    setStopAtChapterEnd: vi.fn(),
    setSleepTimer: vi.fn(),
    addEventListener: (_type: string, fn: () => void) => {
      mocks.sessionListeners.add(fn);
    },
    removeEventListener: (_type: string, fn: () => void) => {
      mocks.sessionListeners.delete(fn);
    },
  },
}));

import PlayerView from '@/app/player/components/PlayerView';
import { Toast } from '@/components/Toast';

const book: Book = {
  hash: 'h1',
  format: 'M4B',
  filePath: 'book.m4b',
  title: 'The Daily Show',
  author: 'A Network',
  createdAt: 0,
  updatedAt: 0,
};

// Minimal fake satisfying only the surface PlayerView actually touches. Cast
// to AudiobookController at the call site - the real class's private fields
// make it impossible to satisfy structurally, same as the plain-object
// controller mocks already used in page.test.tsx.
class FakeController extends EventTarget {
  readonly kind = 'audiobook' as const;
  state = 'playing';
  rate = 1;
  downloadPercent: number | null = null;
  getCurrentChapter(): AudiobookChapter | null {
    return null;
  }
  getChapters(): AudiobookChapter[] {
    return [];
  }
  getPlaybackInfo() {
    return null;
  }
  async start() {}
  async pause() {}
  async backward() {}
  async forward() {}
  async setRate() {}
  async seekToTime() {}
  async seekToChapter() {}
}

const asController = (c: FakeController) => c as unknown as AudiobookController;

// A track the player can't stream is downloaded first, which can take minutes
// (#9474).
describe('PlayerView while a track downloads', () => {
  afterEach(cleanup);

  it('says so until it is done', () => {
    const controller = new FakeController();
    const setPercent = (percent: number | null) =>
      act(() => {
        controller.downloadPercent = percent;
        controller.dispatchEvent(new CustomEvent('tts-download-progress'));
      });
    render(
      <PlayerView
        book={book}
        bookKey='h1-1'
        controller={asController(controller)}
        onGoBack={vi.fn()}
      />,
    );
    expect(screen.queryByText(/Downloading/)).toBeNull();
    // A screen reader hears it once, not at every percent.
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('');
    setPercent(-1);
    expect(status.textContent).toBe('Downloading…');
    setPercent(45);
    expect(screen.getByText('Downloading… {{percent}}%').getAttribute('aria-hidden')).toBe('true');
    expect(status.textContent).toBe('Downloading…');
    setPercent(null);
    expect(screen.queryByText(/Downloading/)).toBeNull();
  });
});

// The player leaves with the session, and a toast shown on it would go too.
describe('PlayerView when the first track fails to load', () => {
  afterEach(cleanup);

  const failAt = (undecodable = false) => {
    const controller = new FakeController();
    const { unmount } = render(
      <PlayerView
        book={book}
        bookKey='h1-1'
        controller={asController(controller)}
        onGoBack={vi.fn()}
      />,
    );
    controller.dispatchEvent(
      new CustomEvent('tts-session-ended', { detail: { reason: 'error', undecodable } }),
    );
    unmount();
    render(<Toast />);
  };

  it('says so on the page it goes back to', () => {
    failAt();
    expect(screen.getByText('Failed to load the audiobook.')).toBeTruthy();
  });

  it('says there that the file is what cannot be played', () => {
    failAt(true);
    expect(screen.getByText("This audio file can't be played")).toBeTruthy();
  });
});

describe('PlayerView session-ended guard', () => {
  beforeEach(() => {
    mocks.getSessionByHash.mockReturnValue(null);
    mocks.sessionListeners.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('calls onGoBack when the session ends for a plain audiobook', () => {
    const onGoBack = vi.fn();
    const controller = new FakeController();

    render(
      <PlayerView
        book={book}
        bookKey='h1-book'
        controller={asController(controller)}
        onGoBack={onGoBack}
      />,
    );

    mocks.getSessionByHash.mockReturnValue(null);
    act(() => {
      mocks.sessionListeners.forEach((fn) => fn());
    });

    expect(onGoBack).toHaveBeenCalledTimes(1);
  });
});

describe('PlayerView rate re-sync', () => {
  beforeEach(() => {
    mocks.getSessionByHash.mockReturnValue(null);
    mocks.sessionListeners.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('re-syncs the displayed speed when the controller is swapped for another book', () => {
    const controller1 = new FakeController();
    controller1.rate = 1;

    const { rerender } = render(
      <PlayerView
        book={book}
        bookKey='h1-ep1'
        controller={asController(controller1)}
        onGoBack={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Speed').textContent).toContain('1×');

    const controller2 = new FakeController();
    controller2.rate = 1.5;

    rerender(
      <PlayerView
        book={book}
        bookKey='h1-ep2'
        controller={asController(controller2)}
        onGoBack={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Speed').textContent).toContain('1.5×');
  });
});

describe('PlayerView picker sheets', () => {
  beforeEach(() => {
    mocks.getSessionByHash.mockReturnValue(null);
    mocks.sessionListeners.clear();
  });

  afterEach(() => {
    cleanup();
  });

  const audiobookOf = () => {
    const controller = new FakeController();
    controller.getChapters = () => [
      { id: 1, title: 'Chapter One', start: 0, end: 120 },
      { id: 2, title: 'Chapter Two', start: 120, end: 240 },
    ];
    return controller;
  };

  it('opens the Speed picker in a dialog over the still-mounted transport, and applies live', () => {
    const controller = audiobookOf();
    const setRateSpy = vi.spyOn(controller, 'setRate');
    render(
      <PlayerView
        book={book}
        bookKey='h1-ep1'
        controller={asController(controller)}
        onGoBack={vi.fn()}
      />,
    );

    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByLabelText('Speed'));

    expect(screen.getByRole('dialog')).toBeTruthy();
    // Transport (scrubber, cover) stays mounted underneath the sheet.
    expect(screen.getByTestId('scrubber')).toBeTruthy();

    const slider = screen.getByRole('slider');
    fireEvent.change(slider, { target: { value: '1.5' } });
    fireEvent.pointerUp(slider);
    // Speed applies live, straight to the controller - no "confirm" step.
    expect(setRateSpy).toHaveBeenCalledWith(1.5);
  });

  it('dismissing the Speed sheet returns to the transport', () => {
    const controller = audiobookOf();
    render(
      <PlayerView
        book={book}
        bookKey='h1-ep1'
        controller={asController(controller)}
        onGoBack={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText('Speed'));
    expect(screen.getByRole('dialog')).toBeTruthy();

    // Matches the Settings-sheet dismissal convention: the Dialog's own
    // close affordance calls onClose. The default header renders both a
    // mobile back-styled button and a desktop pill, both labeled 'Close'.
    fireEvent.click(screen.getAllByLabelText('Close')[0]!);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('scrubber')).toBeTruthy();
  });

  it('opens the Sleep Timer picker and selecting an option applies it and closes the sheet', () => {
    const controller = audiobookOf();
    render(
      <PlayerView
        book={book}
        bookKey='h1-ep1'
        controller={asController(controller)}
        onGoBack={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText('Sleep Timer'));
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(screen.getByText('End of Chapter'));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('scrubber')).toBeTruthy();
  });

  it('opens the Chapters picker and tapping a chapter seeks and closes the sheet', () => {
    const controller = audiobookOf();
    const seekSpy = vi.spyOn(controller, 'seekToChapter');
    render(
      <PlayerView
        book={book}
        bookKey='h1-ep1'
        controller={asController(controller)}
        onGoBack={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText('Chapters'));
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(screen.getByText('Chapter Two'));

    expect(seekSpy).toHaveBeenCalledWith(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('scrubber')).toBeTruthy();
  });
});

// On desktop the window has no OS title bar: WindowButtons binds the drag
// listeners to the header it is given, so a route that omits it leaves the
// window unmovable from that page.
describe('PlayerView desktop window chrome', () => {
  afterEach(() => {
    cleanup();
    env.appService = null;
  });

  it('renders the window controls so the header can drag the window', () => {
    env.appService = { hasWindowBar: true };

    const { container } = render(
      <PlayerView
        book={book}
        bookKey='h1'
        controller={asController(new FakeController())}
        onGoBack={vi.fn()}
      />,
    );

    expect(container.querySelector('.window-buttons')).not.toBeNull();
  });

  it('omits them where the OS draws the title bar', () => {
    env.appService = { hasWindowBar: false };

    const { container } = render(
      <PlayerView
        book={book}
        bookKey='h1'
        controller={asController(new FakeController())}
        onGoBack={vi.fn()}
      />,
    );

    expect(container.querySelector('.window-buttons')).toBeNull();
  });
});
