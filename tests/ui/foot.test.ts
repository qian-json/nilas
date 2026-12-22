// --foot follows the measured height of the fixed bar at the bottom of the screen.
import { describe, expect, test } from 'vitest';
import { FOOT_VAR, footHeight, trackFoot, type SizeWatcher } from '../../src/app/ui/foot';

/** An element whose height the test sets; 0 stands for display: none. */
function bar(height: number) {
  return { height, getBoundingClientRect() { return { height: this.height } as DOMRect; } };
}

/** A target that records style.setProperty and removeProperty. */
function target() {
  const props = new Map<string, string>();
  return {
    props,
    style: {
      setProperty: (k: string, v: string) => void props.set(k, v),
      removeProperty: (k: string) => void props.delete(k),
    },
  };
}

/** A fake ResizeObserver: the test calls fire() where a browser would report a new size. */
function fakeWatcher() {
  const made: { onChange: () => void; seen: Set<unknown>; off: boolean }[] = [];
  class Fake implements SizeWatcher {
    seen = new Set<unknown>();
    off = false;
    constructor(public onChange: () => void) { made.push(this); }
    observe(el: Element) { this.seen.add(el); }
    unobserve(el: Element) { this.seen.delete(el); }
    disconnect() { this.off = true; this.seen.clear(); }
  }
  return { Fake, made, fire: () => made.forEach((w) => w.onChange()) };
}

const asEl = (x: unknown) => x as Element;
const asTarget = (x: unknown) => x as HTMLElement;

describe('footHeight', () => {
  test('the tallest shown bar, rounded up to a whole pixel', () => {
    expect(footHeight([asEl(bar(40)), asEl(bar(56.2))])).toBe(57);
  });
  test('a hidden bar measures 0 and does not count; no bars give 0', () => {
    expect(footHeight([asEl(bar(0)), asEl(bar(44))])).toBe(44);
    expect(footHeight([])).toBe(0);
  });
});

describe('trackFoot', () => {
  test('sets --foot when a bar is watched and again when it changes height', () => {
    const t = target();
    const w = fakeWatcher();
    const foot = bar(40);
    const tracker = trackFoot(asTarget(t), w.Fake);
    tracker.watch(asEl(foot));
    expect(t.props.get(FOOT_VAR)).toBe('40px');
    // The footer sentence wraps to two lines at 1024 px.
    foot.height = 56;
    w.fire();
    expect(t.props.get(FOOT_VAR)).toBe('56px');
  });

  test('on the phone lake screen the notice replaces the hidden footer', () => {
    const t = target();
    const w = fakeWatcher();
    const foot = bar(74);
    const tracker = trackFoot(asTarget(t), w.Fake);
    tracker.watch(asEl(foot));
    const notice = bar(44);
    const stop = tracker.watch(asEl(notice));
    foot.height = 0;
    w.fire();
    expect(t.props.get(FOOT_VAR)).toBe('44px');
    // Back on the home screen: the notice is gone and the footer shows again.
    stop();
    foot.height = 74;
    w.fire();
    expect(t.props.get(FOOT_VAR)).toBe('74px');
    expect(w.made[0].seen.has(notice)).toBe(false);
  });

  test('dispose stops watching and hands --foot back to the default in tokens.css', () => {
    const t = target();
    const w = fakeWatcher();
    const tracker = trackFoot(asTarget(t), w.Fake);
    tracker.watch(asEl(bar(40)));
    tracker.dispose();
    expect(t.props.has(FOOT_VAR)).toBe(false);
    expect(w.made[0].off).toBe(true);
  });

  test('without ResizeObserver it still measures on watch and on update', () => {
    const t = target();
    const foot = bar(52);
    const tracker = trackFoot(asTarget(t), null);
    tracker.watch(asEl(foot));
    expect(t.props.get(FOOT_VAR)).toBe('52px');
    foot.height = 60;
    tracker.update();
    expect(t.props.get(FOOT_VAR)).toBe('60px');
    tracker.dispose();
  });
});
