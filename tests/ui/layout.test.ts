import { afterEach, describe, expect, test, vi } from 'vitest';
import { BREAKPOINT_PX, currentLayout, LAYOUTS, layoutHome, layoutName } from '../../src/app/ui/layout';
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
