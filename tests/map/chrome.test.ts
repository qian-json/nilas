// The zoom buttons and the OpenStreetMap credit: white and quiet, 44 px buttons,
// a clear focus ring and readable credit text. map.css names tokens from tokens.css,
// so each value is resolved through that file before it is checked.
import { describe, expect, test } from 'vitest';
import { MAP_CLASSES, ZOOM_BUTTONS } from '../../src/app/map/index';
import { colour, readRepo, resolve, rule as ruleIn, type Rgba } from '../ui/css';

const CSS = readRepo('src/app/map/map.css');
const SOURCE = readRepo('src/app/map/index.ts');

/** The declarations of the rule whose selector is exactly `selector`, with tokens resolved. */
function rule(selector: string): Record<string, string> {
  const out = ruleIn(CSS, selector);
  for (const k of Object.keys(out)) out[k] = resolve(out[k]);
  return out;
}

type Rgb = [number, number, number];
const rgb = (c: Rgba): Rgb => [c[0], c[1], c[2]];
const hex = (h: string): Rgb => rgb(colour(h));
const over = (top: Rgb, alpha: number, under: Rgb): Rgb =>
  top.map((c, i) => c * alpha + under[i] * (1 - alpha)) as Rgb;
function luminance([r, g, b]: Rgb): number {
  const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const BUTTON = `.${MAP_CLASSES.controls} .${MAP_CLASSES.zoom}`;
const CREDIT = `.${MAP_CLASSES.credit}`;
const PAGE = colour(resolve('var(--c-page)'));
const INK = colour(resolve('var(--c-ink)'));
const WATER = resolve('var(--c-water)');
const RING = `3px solid ${WATER}`;

const close = (a: Rgba, b: Rgba) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));
/** A border shorthand such as "1px solid color-mix(...)": width, style, colour. */
function border(value: string): [string, string, Rgba] {
  const [w, s, ...c] = value.split(' ');
  return [w, s, colour(c.join(' '))];
}

describe('zoom buttons', () => {
  test('there are two, named "Zoom in" and "Zoom out" for screen readers', () => {
    expect(ZOOM_BUTTONS.map((b) => b.label)).toEqual(['Zoom in', 'Zoom out']);
    expect(ZOOM_BUTTONS.map((b) => b.dz)).toEqual([1, -1]);
    expect(SOURCE).toContain("b.setAttribute('aria-label', label)");
  });

  test('the buttons get their class and carry no inline colours', () => {
    expect(SOURCE).toContain('b.className = MAP_CLASSES.zoom');
    expect(SOURCE).toContain('controls.className = MAP_CLASSES.controls');
    expect(SOURCE).not.toMatch(/#fff\b|#222\b|#333\b|rgba\(255,\s*255,\s*255,\s*0\.8\)/);
  });

  test('white, with a water blue sign that is easy to see and a 1 px border', () => {
    const r = rule(BUTTON);
    close(colour(r.background), PAGE);
    close(colour(r.color), colour(WATER));
    expect(contrast(rgb(colour(r.color)), rgb(PAGE))).toBeGreaterThan(4.5);
    const [w, style, c] = border(r.border);
    expect([w, style]).toEqual(['1px', 'solid']);
    // The edge of a control needs 3 to 1 (WCAG 1.4.11).
    expect(contrast(over(rgb(c), c[3], rgb(PAGE)), rgb(PAGE))).toBeGreaterThan(3);
  });

  test('each button is a 44 by 44 px touch target', () => {
    const r = rule(BUTTON);
    for (const p of ['width', 'height', 'min-width', 'min-height']) expect(r[p]).toBe('44px');
    expect(r.padding).toBe('0');
    expect(r['box-sizing']).toBe('border-box');
  });

  test('keyboard focus shows a 3 px ring above the other button', () => {
    const r = rule(`${BUTTON}:focus-visible`);
    expect(r.outline).toBe(RING);
    expect(r['z-index']).toBe('2');
    // The group must not clip the ring.
    expect(rule(`.${MAP_CLASSES.controls}`).overflow).toBeUndefined();
  });

  test('the selector outranks the global button:hover rule in base.css', () => {
    // Two classes (0,2,0) beat one class and one element (0,1,1).
    expect(BUTTON.match(/\./g)).toHaveLength(2);
  });
});

describe('OpenStreetMap credit', () => {
  test('the credit keeps the link to the OpenStreetMap copyright page', () => {
    expect(SOURCE).toContain('href="https://www.openstreetmap.org/copyright"');
    expect(SOURCE).toContain('OpenStreetMap</a> contributors');
    expect(SOURCE).toContain('credit.className = MAP_CLASSES.credit');
  });

  test('white box, ink text, underlined link, text at least 14 px', () => {
    const r = rule(CREDIT);
    close(colour(r.background), [PAGE[0], PAGE[1], PAGE[2], 0.9]);
    close(colour(r.color), INK);
    // 1 rem is 16 px.
    const size = /([\d.]+)rem/.exec(r.font)!;
    expect(Number(size[1]) * 16).toBeGreaterThanOrEqual(14);
    close(colour(rule(`${CREDIT} a`).color), colour(WATER));
    expect(rule(`${CREDIT} a`)['text-decoration']).toBe('underline');
    expect(rule(`${CREDIT} a:focus-visible`).outline).toBe(RING);
  });

  test('the credit box is not a flex or grid box, so the spaces around the link stay', () => {
    // In a flex or grid box the text runs become items and their edge spaces are dropped,
    // which drew "©OpenStreetMapcontributors".
    expect(rule(CREDIT).display).not.toMatch(/flex|grid/);
  });

  test('the credit text and its link on the 90% box pass WCAG AA (4.5 to 1) over a white or black map', () => {
    for (const under of [hex('#ffffff'), hex('#000000'), hex('#e9eef0')]) {
      const box = over(rgb(PAGE), 0.9, under);
      expect(contrast(rgb(INK), box)).toBeGreaterThan(4.5);
      expect(contrast(hex(WATER), box)).toBeGreaterThan(4.5);
    }
  });
});

describe('map canvas focus', () => {
  test('a ring element after the canvas shows keyboard focus', () => {
    expect(rule(`.${MAP_CLASSES.canvas}:focus-visible + .${MAP_CLASSES.focusRing}`)['box-shadow'])
      .toBe(`inset 0 0 0 3px ${WATER}`);
    expect(rule(`.${MAP_CLASSES.focusRing}`)['pointer-events']).toBe('none');
    // The ring must come straight after the canvas for the + selector to match.
    expect(SOURCE.indexOf('el.appendChild(canvas)')).toBeLessThan(SOURCE.indexOf('el.appendChild(focusRing)'));
    expect(SOURCE.indexOf('el.appendChild(focusRing)')).toBeLessThan(SOURCE.indexOf('el.appendChild(credit)'));
  });
});

describe('the wheel', () => {
  test('zooms the map of the lake screen by itself, and leaves the page alone on the landing page', () => {
    const src = (f: string) => readRepo(`src/app/${f}`);
    expect(src('map/index.ts')).toContain('return opts.wheel || e.ctrlKey || e.metaKey');
    expect(src('ui/lakeMap.ts')).toContain('wheel: true');
    expect(src('ui/layoutDesktop.ts')).not.toContain('wheel');
  });
});
