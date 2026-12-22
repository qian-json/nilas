import { afterEach, describe, expect, test, vi } from 'vitest';
import { BREAKPOINT_PX, currentLayout, LAYOUTS, layoutHome, layoutName } from '../../src/app/ui/layout';
import { DEMO_LAKES } from '../../src/app/ui/demo';
import { homeView } from '../../src/app/ui/layoutDesktop';
import { readRepo, stripComments } from './css';

afterEach(() => vi.unstubAllGlobals());

describe('layout choice', () => {
  test('the breakpoint is 1024 px, the same as desktop.css and mobile.css', () => {
    expect(BREAKPOINT_PX).toBe(1024);
    expect(stripComments(readRepo('src/app/style/desktop.css'))).toContain(`@media (min-width: ${BREAKPOINT_PX}px)`);
    expect(stripComments(readRepo('src/app/style/mobile.css'))).toContain(`@media (max-width: ${BREAKPOINT_PX - 0.02}px)`);
  });

  test('widths under the breakpoint are mobile, the rest desktop', () => {
    expect(layoutName(375)).toBe('mobile');
    expect(layoutName(1023.98)).toBe('mobile');
    expect(layoutName(1024)).toBe('desktop');
    expect(layoutName(1440)).toBe('desktop');
  });

  test('without a browser the layout is desktop', () => {
    expect(currentLayout()).toBe('desktop');
  });

  test('currentLayout follows the media query', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q !== `(min-width: ${BREAKPOINT_PX}px)` }));
    expect(currentLayout()).toBe('mobile');
  });

  test('there is one desktop and one mobile layout', () => {
    expect(LAYOUTS.map((l) => l.name)).toEqual(['desktop', 'mobile']);
  });
});

describe('home hooks', () => {
  const parts = (focus = vi.fn()) => ({ root: {} as HTMLElement, search: { focus } as unknown as HTMLInputElement, map: {} as HTMLElement, onPick: vi.fn() });

  test('with a mouse or trackpad the search box takes focus without scrolling', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: fine)' }));
    const p = parts();
    layoutHome(p)();
    expect(p.search.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  test('on a touch screen it does not, so the keyboard stays closed', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const p = parts();
    layoutHome(p)();
    expect(p.search.focus).not.toHaveBeenCalled();
  });
});

describe('phone layout', () => {
  const css = stripComments(readRepo('src/app/style/mobile.css'));
  const base = stripComments(readRepo('src/app/style/base.css'));

  test('what it adds is hidden on wide screens and shown by mobile.css', () => {
    expect(base).toMatch(/\.locate\.choose, \.leave, \.map-open \{ display: none; \}/);
    for (const c of ['.choose', '.leave', '.map-open']) expect(css, c).toMatch(new RegExp(`\\${c} \\{[^}]*display: inline-(flex|grid)|\\${c} \\{[^}]*display: (grid|flex)`));
  });

  test('searching hides the rest of the home screen but never the credit line', () => {
    const hidden = /\.home\.searching :is\(([^)]*)\) \{ display: none/.exec(css)?.[1] ?? '';
    expect(hidden).toContain('.intro');
    expect(hidden).not.toMatch(/credit|\.more|\.find|\.status/);
  });

  test('with no lake outline the map has no "Lake outline" heading', () => {
    expect(css).toMatch(/\[data-view='loading'\], \[data-view='failed'\]\) > \.place h2 \{ display: none/);
    expect(readRepo('src/app/ui/lakeView.ts')).toContain("setView('failed')");
  });

  test('the small map has no button on top of it: the row under it opens the map, and its tap area covers the picture', () => {
    expect(readRepo('src/app/ui/layoutMobile.ts')).toContain('map?.after(open)');
    const height = /\.place \.map \{ height: (\d+)px/.exec(css)?.[1];
    expect(css).toMatch(new RegExp(`\\.map-open::before \\{[^}]*inset: -${height}px `));
  });

  test('the edges of the screen are kept clear of the notch and the home bar', () => {
    for (const side of ['top', 'bottom', 'left', 'right']) expect(css).toContain(`env(safe-area-inset-${side})`);
    expect(base).toMatch(/\.map-panel \{[^}]*env\(safe-area-inset-bottom\)/);
  });
});

describe('home map view', () => {
  const own = { at: { lat: 61.5, lon: 23.8 } };

  test('it opens on the last lake looked up, past any example lake', () => {
    expect(homeView([{ at: DEMO_LAKES[2].at }, own]).center).toEqual(own.at);
  });

  test('with no lake looked up, or only example lakes, it shows two of the example lakes', () => {
    expect(homeView([])).toEqual(homeView(DEMO_LAKES));
    expect(homeView([])).toEqual({ center: { lat: 46.4, lon: -91.4 }, zoom: 6 });
  });
});

describe('file split', () => {
  test('the lake screen only composes: under 200 lines', () => {
    expect(readRepo('src/app/ui/lakeView.ts').split('\n').length).toBeLessThan(200);
  });

  test('layout code stays in the layout files', () => {
    // The focus-on-load rule and the home map live only in layoutDesktop.ts.
    for (const f of ['lakeView.ts', 'home.ts', 'search.ts', 'app.ts']) {
      const src = readRepo(`src/app/ui/${f}`);
      expect(src, f).not.toContain('min-width');
      expect(src, f).not.toContain('pointer: fine');
    }
    expect(readRepo('src/app/ui/layoutDesktop.ts')).toContain(`(min-width: ${BREAKPOINT_PX}px)`);
    expect(readRepo('src/app/ui/layoutDesktop.ts')).toContain('(pointer: fine)');
  });
});
