// Layout-only behaviour, kept apart so the desktop layout (layoutDesktop.ts, desktop.css) and the
// phone layout (layoutMobile.ts, mobile.css) live in different files.
//
// Both layouts' hooks run on every screen, and each part decides for itself where it applies: by its
// own CSS (desktop.css or mobile.css, split at BREAKPOINT_PX) or by its own media query. So a window
// resized across the breakpoint changes layout without a re-render. Use currentLayout() only for a
// choice that must be made once, when a screen renders.
import type { Lake, LatLon } from '../../core/types';
import { desktop } from './layoutDesktop';
import { mobile } from './layoutMobile';

/** The width where the desktop layout starts. desktop.css and mobile.css split here too. */
export const BREAKPOINT_PX = 1024;

export type LayoutName = 'desktop' | 'mobile';
type Cleanup = () => void;

export interface HomeParts {
  root: HTMLElement;
  /** The search box. */
  search: HTMLInputElement;
  /** The empty box beside the column, for the map. mobile.css hides it. */
  map: HTMLElement;
  /** Opens the lake at a point picked on the map. */
  onPick(at: LatLon): void;
}

export interface LakeParts {
  /** The screen element; the lake screen's main is its first child. */
  root: HTMLElement;
  /** The lake shown now, or null, and the point that was looked up last. */
  view(): { lake: Lake | null; at: LatLon | null };
  /** Opens the lake at a point picked on a map. */
  onPick(at: LatLon): void;
}

export interface Layout {
  name: LayoutName;
  /** Runs after the home screen renders. May return a cleanup. */
  home?(p: HomeParts): Cleanup | void;
  /** Runs after the lake screen renders. May append to p.root. */
  lake?(p: LakeParts): Cleanup | void;
}

export const LAYOUTS: readonly Layout[] = [desktop, mobile];

/** The layout for a viewport width in CSS pixels. */
export function layoutName(widthPx: number): LayoutName {
  return widthPx >= BREAKPOINT_PX ? 'desktop' : 'mobile';
}

/** The layout for the window now; 'desktop' outside a browser. */
export function currentLayout(): LayoutName {
  if (typeof matchMedia !== 'function') return 'desktop';
  return matchMedia(`(min-width: ${BREAKPOINT_PX}px)`).matches ? 'desktop' : 'mobile';
}

function runAll(fn: (l: Layout) => Cleanup | void): Cleanup {
  const done = LAYOUTS.map(fn).filter((c): c is Cleanup => typeof c === 'function');
  return () => done.forEach((c) => c());
}

export const layoutHome = (p: HomeParts): Cleanup => runAll((l) => l.home?.(p));
export const layoutLake = (p: LakeParts): Cleanup => runAll((l) => l.lake?.(p));
