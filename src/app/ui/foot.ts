// The bar fixed to the bottom of the screen (the estimate footer, or the one-line notice on
// the lake screen of a phone) changes height: its sentence wraps to two or four lines on
// narrow screens, the font loads late, the notice opens. The layout reserves room for it
// through the CSS variable --foot, so this keeps --foot equal to the bar's measured height.

/** The smallest part of a ResizeObserver this module uses, so tests can pass a fake. */
export interface SizeWatcher {
  observe(el: Element): void;
  unobserve(el: Element): void;
  disconnect(): void;
}
export type SizeWatcherCtor = new (onChange: () => void) => SizeWatcher;

export interface FootTracker {
  /** Starts measuring el. Returns a function that stops. */
  watch(el: Element): () => void;
  /** Measures again now. */
  update(): void;
  /** Stops measuring everything and removes --foot, so the default in tokens.css applies. */
  dispose(): void;
}

export const FOOT_VAR = '--foot';

/**
 * The height in whole pixels that the bottom bars cover: the tallest of them.
 * A bar that is not shown (display: none) measures 0 and so does not count.
 */
export function footHeight(els: Iterable<Element>): number {
  let px = 0;
  for (const el of els) px = Math.max(px, el.getBoundingClientRect().height);
  return Math.ceil(px);
}

/**
 * Keeps --foot on target (usually document.documentElement) equal to footHeight of the
 * watched bars. Without ResizeObserver (Watcher null) it measures on window resize instead.
 */
export function trackFoot(
  target: HTMLElement,
  Watcher: SizeWatcherCtor | null = globalThis.ResizeObserver ?? null,
): FootTracker {
  const els = new Set<Element>();
  let last = '';

  function update(): void {
    const value = els.size ? `${footHeight(els)}px` : '';
    if (value === last) return;
    last = value;
    if (value) target.style.setProperty(FOOT_VAR, value);
    else target.style.removeProperty(FOOT_VAR);
  }

  const watcher = Watcher ? new Watcher(update) : null;
  const onResize = (): void => update();
  if (!watcher && typeof window !== 'undefined') window.addEventListener('resize', onResize);

  return {
    watch(el) {
      els.add(el);
      watcher?.observe(el);
      update();
      return () => {
        if (!els.delete(el)) return;
        watcher?.unobserve(el);
        update();
      };
    },
    update,
    dispose() {
      watcher?.disconnect();
      if (!watcher && typeof window !== 'undefined') window.removeEventListener('resize', onResize);
      els.clear();
      update();
    },
  };
}
