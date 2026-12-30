import { useEffect } from 'react';
import { getOSPlatform } from '@/utils/misc';

const TRIGGER_THRESHOLD_STAGE1 = 120;
const TRIGGER_THRESHOLD_STAGE2 = 400;
const PULL_SHOW_THRESHOLD = 10;
const LOADING_HEIGHT = 48;
// Rubber-band resistance: the content follows the finger at k of its speed at
// first and saturates at MAX px, so a pull feels like a stiff overscroll
// rather than dragging the shelf (34px at the 120px trigger, 74px at 400px).
const DAMPING_MAX = 96;
const DAMPING_K = 0.35;
const SNAP_BACK_TRANSITION = 'transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1)';

function createApprFunction(MAX: number, k: number) {
  return (x: number) => MAX * (1 - Math.exp((-k * x) / MAX));
}

function getWrappers(el: HTMLElement): HTMLElement[] {
  return Array.from(el.querySelectorAll<HTMLElement>('.transform-wrapper'));
}

// Takes the scroller element itself, held in state by the caller, not a ref:
// an effect keyed on `ref.current` can miss the element for good. The library
// scroller is Virtuoso's, set after the page's effects ran; React can throw
// away the next page render when no state changed, dropping its effects, and
// later renders then see the same deps and never run them.
export const usePullToRefresh = (
  scroller: HTMLDivElement | null,
  onTriggerStage1: () => Promise<void> | void,
  onTriggerStage2?: () => Promise<void> | void,
) => {
  useEffect(() => {
    if (!scroller) return;
    const el: HTMLDivElement = scroller;

    const appr = createApprFunction(DAMPING_MAX, DAMPING_K);
    let isLoading = false;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let resetTransitionTimer: ReturnType<typeof setTimeout> | null = null;
    let activeCleanup: (() => void) | null = null;
    let activeLoadingCleanup: (() => void) | null = null;

    // The scroller keeps its native overscroll (#5148). iOS WKWebView bounces
    // a nested scroller natively, so there the rubber-band carries the content
    // and the hook only drives the spinner and the trigger. Chromium never
    // draws an overscroll effect for a nested scroller (and the Android
    // WebView draws none for a document that does not scroll), so elsewhere
    // the hook translates the content itself, at both edges.
    const nativeBounce = getOSPlatform() === 'ios';

    function clearSettleTimer() {
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
    }

    function clearResetTransitionTimer() {
      if (resetTransitionTimer !== null) {
        clearTimeout(resetTransitionTimer);
        resetTransitionTimer = null;
      }
    }

    function clearWrapperTransitions(wrappers: HTMLElement[]) {
      clearResetTransitionTimer();
      for (const wrapper of wrappers) {
        wrapper.style.transition = '';
      }
    }

    function snapWrappersBack(wrappers: HTMLElement[], transition: string, durationMs: number) {
      clearResetTransitionTimer();
      for (const wrapper of wrappers) {
        wrapper.style.transition = transition;
        wrapper.style.transform = 'translateY(0)';
      }
      if (wrappers.length > 0) {
        resetTransitionTimer = setTimeout(() => {
          resetTransitionTimer = null;
          for (const wrapper of wrappers) {
            wrapper.style.transition = '';
          }
        }, durationMs);
      }
    }

    function getOrCreateLoadingSpinner(parentEl: HTMLDivElement): HTMLElement {
      const existing = parentEl.querySelector<HTMLElement>('.pull-refresh-loading');
      if (existing) return existing;

      const loadingSpinner = document.createElement('div');
      loadingSpinner.className = 'pull-refresh-loading';
      loadingSpinner.setAttribute('aria-hidden', 'true');
      loadingSpinner.innerHTML = `<span class="pull-refresh-pill"><span class="loading loading-infinity pull-refresh-spinner"></span></span>`;
      parentEl.appendChild(loadingSpinner);
      return loadingSpinner;
    }

    function showLoadingSpinner(
      parentEl: HTMLDivElement,
      height: number,
      opacity = 1,
      ready = false,
    ) {
      const loadingSpinner = getOrCreateLoadingSpinner(parentEl);
      delete loadingSpinner.dataset['loading'];
      delete loadingSpinner.dataset['floating'];
      loadingSpinner.dataset['ready'] = ready ? 'true' : 'false';
      loadingSpinner.style.transition = 'opacity 0.15s ease-out';
      loadingSpinner.style.height = `${Math.max(0, height)}px`;
      loadingSpinner.style.opacity = opacity.toString();
    }

    function hideLoadingSpinner(parentEl: HTMLDivElement | null) {
      const loadingSpinner = parentEl?.querySelector('.pull-refresh-loading');
      if (loadingSpinner) {
        loadingSpinner.remove();
      }
    }

    el.addEventListener('touchstart', handleTouchStart, { passive: true });

    function handleTouchStart(startEvent: TouchEvent) {
      if (el.closest('[data-dragging="true"]')) return;

      const atTop = el.scrollTop <= 0;
      const atBottom = el.scrollTop >= el.scrollHeight - el.clientHeight - 1;
      if (!atTop && !atBottom) return;
      const canBottomBounce = atBottom && !nativeBounce;
      let bottomPull = false;
      let topPull = false;

      clearWrapperTransitions(nativeBounce ? [] : getWrappers(el));

      const initialX = startEvent.touches[0]!.clientX;
      const initialY = startEvent.touches[0]!.clientY;

      el.addEventListener('touchmove', handleTouchMove, { passive: true });
      el.addEventListener('touchend', handleTouchEnd);
      el.addEventListener('touchcancel', handleTouchCancel);

      function detachGesture() {
        el.removeEventListener('touchmove', handleTouchMove);
        el.removeEventListener('touchend', handleTouchEnd);
        el.removeEventListener('touchcancel', handleTouchCancel);
        if (activeCleanup === detachGesture) activeCleanup = null;
      }

      activeCleanup = detachGesture;

      // The browser can cancel a touch (a system gesture, a native scroll
      // takeover), and touchend never fires then: snap back and let go of
      // the gesture without refreshing.
      function handleTouchCancel() {
        detachGesture();
        hideLoadingSpinner(el.parentNode as HTMLDivElement | null);
        snapWrappersBack(nativeBounce ? [] : getWrappers(el), SNAP_BACK_TRANSITION, 250);
      }

      function handleTouchMove(moveEvent: TouchEvent) {
        if (el.closest('[data-dragging="true"]')) {
          handleTouchCancel();
          return;
        }
        if (isLoading) return;

        const currentX = moveEvent.touches[0]!.clientX;
        const currentY = moveEvent.touches[0]!.clientY;
        const dx = currentX - initialX;
        const dy = currentY - initialY;
        if (Math.abs(dx) * 2 > Math.abs(dy)) return;

        const parentEl = el.parentNode as HTMLDivElement;

        // Re-check the edge on every move: a virtualized list can grow under
        // the finger (a programmatic jump lands before the rows below are
        // measured), and once it can scroll again the drag must scroll it.
        const stillAtBottom = el.scrollTop >= el.scrollHeight - el.clientHeight - 1;
        if (dy < 0 && canBottomBounce && stillAtBottom) {
          if (topPull) {
            topPull = false;
            hideLoadingSpinner(parentEl);
          }
          bottomPull = true;
          for (const wrapper of getWrappers(el)) {
            wrapper.style.transform = `translate3d(0, ${-appr(-dy)}px, 0)`;
          }
          return;
        }
        if (bottomPull) {
          // Dragged back past the starting point, or the scroller can scroll
          // again: hand the gesture back to native scrolling.
          bottomPull = false;
          for (const wrapper of getWrappers(el)) {
            wrapper.style.transform = '';
          }
        }
        if (dy <= 0) {
          if (topPull) {
            topPull = false;
            hideLoadingSpinner(parentEl);
            if (!nativeBounce) {
              for (const wrapper of getWrappers(el)) {
                wrapper.style.transform = '';
              }
            }
          }
          return;
        }
        if (!atTop) return;

        topPull = true;
        const transformValue = appr(dy);
        const gapHeight = nativeBounce && el.scrollTop < 0 ? -el.scrollTop : transformValue;

        if (dy > PULL_SHOW_THRESHOLD) {
          const opacity = Math.min(
            1,
            (dy - PULL_SHOW_THRESHOLD) / (TRIGGER_THRESHOLD_STAGE1 - PULL_SHOW_THRESHOLD),
          );
          showLoadingSpinner(parentEl, gapHeight, opacity, dy > TRIGGER_THRESHOLD_STAGE1);
        } else {
          hideLoadingSpinner(parentEl);
        }

        // The scroller can hold several transform targets (e.g. the recently
        // read shelf in the Virtuoso Header plus the book list) — drag them
        // all in lockstep so the whole shelf follows the pull.
        if (!nativeBounce) {
          for (const wrapper of getWrappers(el)) {
            wrapper.style.transform = `translate3d(0, ${transformValue}px, 0)`;
          }
        }
      }

      async function handleTouchEnd(endEvent: TouchEvent) {
        if (el.closest('[data-dragging="true"]')) {
          handleTouchCancel();
          return;
        }

        const wrappers = nativeBounce ? [] : getWrappers(el);
        const parentEl = el.parentNode as HTMLDivElement;

        const y = endEvent.changedTouches[0]!.clientY;
        const dy = y - initialY;

        detachGesture();
        if (!atTop && !bottomPull) return;

        const isStage2 = onTriggerStage2 && dy > TRIGGER_THRESHOLD_STAGE2;
        const isStage1 = dy > TRIGGER_THRESHOLD_STAGE1;

        if (isStage2 || isStage1) {
          isLoading = true;
          clearSettleTimer();
          clearWrapperTransitions(wrappers);

          const loadingSpinner = getOrCreateLoadingSpinner(parentEl);
          const targetPosition = LOADING_HEIGHT;

          if (!nativeBounce) {
            for (const wrapper of wrappers) {
              wrapper.style.transition = 'transform 0.2s ease-out';
              wrapper.style.transform = `translateY(${targetPosition}px)`;
            }

            delete loadingSpinner.dataset['ready'];
            loadingSpinner.dataset['loading'] = 'true';
            delete loadingSpinner.dataset['floating'];
            loadingSpinner.style.transition = 'height 0.2s ease-out, opacity 0.15s ease-out';
            loadingSpinner.style.height = `${targetPosition}px`;
            loadingSpinner.style.opacity = '1';

            settleTimer = setTimeout(() => {
              settleTimer = null;
              for (const wrapper of wrappers) {
                wrapper.style.transition = '';
              }
              if (loadingSpinner.isConnected) {
                loadingSpinner.style.transition = 'opacity 0.15s ease-out';
              }
            }, 200);
          } else {
            delete loadingSpinner.dataset['ready'];
            loadingSpinner.dataset['loading'] = 'true';
            loadingSpinner.dataset['floating'] = 'true';
            loadingSpinner.style.transition = 'opacity 0.15s ease-out';
            loadingSpinner.style.height = '';
            loadingSpinner.style.opacity = '1';
          }

          // Add touch listeners during loading to detect pull up and adjust the revealed gap
          let loadingTouchStartY = 0;
          const handleLoadingTouchStart = (e: TouchEvent) => {
            loadingTouchStartY = e.touches[0]!.clientY;
          };
          const handleLoadingTouchMove = (e: TouchEvent) => {
            const currentY = e.touches[0]!.clientY;
            const pullDelta = currentY - loadingTouchStartY;

            // User pulled up significantly, reset
            if (pullDelta < -30) {
              clearSettleTimer();
              snapWrappersBack(wrappers, 'transform 0.3s ease-out', 300);
              hideLoadingSpinner(parentEl);
              detachLoadingListeners();
              return;
            }

            if (!nativeBounce) {
              const newTransform = Math.max(
                0,
                Math.min(
                  DAMPING_MAX,
                  targetPosition + (pullDelta > 0 ? appr(pullDelta) : pullDelta),
                ),
              );
              clearSettleTimer();
              clearWrapperTransitions(wrappers);
              for (const wrapper of wrappers) {
                wrapper.style.transform = `translate3d(0, ${newTransform}px, 0)`;
              }
              const spinner = parentEl.querySelector<HTMLElement>('.pull-refresh-loading');
              if (spinner) {
                spinner.style.transition = 'opacity 0.15s ease-out';
                spinner.style.height = `${newTransform}px`;
                spinner.style.opacity = '1';
              }
            }
          };

          const detachLoadingListeners = () => {
            el.removeEventListener('touchstart', handleLoadingTouchStart);
            el.removeEventListener('touchmove', handleLoadingTouchMove);
            if (activeLoadingCleanup === detachLoadingListeners) activeLoadingCleanup = null;
          };

          if (!nativeBounce) {
            activeLoadingCleanup = detachLoadingListeners;
            el.addEventListener('touchstart', handleLoadingTouchStart, { passive: true });
            el.addEventListener('touchmove', handleLoadingTouchMove, { passive: true });
          }

          try {
            const triggerFn = isStage2 ? onTriggerStage2 : onTriggerStage1;
            await Promise.resolve(triggerFn());
          } catch (error) {
            console.error('Pull to refresh error:', error);
          } finally {
            isLoading = false;
            clearSettleTimer();
            hideLoadingSpinner(parentEl);
            snapWrappersBack(wrappers, 'transform 0.3s ease-out', 300);
            detachLoadingListeners();
          }
        } else {
          hideLoadingSpinner(parentEl);
          snapWrappersBack(wrappers, SNAP_BACK_TRANSITION, 250);
        }
      }
    }

    return () => {
      clearSettleTimer();
      clearResetTransitionTimer();
      activeCleanup?.();
      activeLoadingCleanup?.();
      hideLoadingSpinner(el.parentNode as HTMLDivElement | null);
      el.removeEventListener('touchstart', handleTouchStart);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller]);
};
