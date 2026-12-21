// The zoom buttons and the OpenStreetMap credit: dark colours, 44 px buttons,
// an orange focus ring and readable credit text.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { MAP_CLASSES, ZOOM_BUTTONS } from '../../src/app/map/index';

const CSS = readFileSync(fileURLToPath(new URL('../../src/app/map/map.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');
const SOURCE = readFileSync(fileURLToPath(new URL('../../src/app/map/index.ts', import.meta.url)), 'utf8');

/** The declarations of the rule whose selector is exactly `selector`, as a property map. */
function rule(selector: string): Record<string, string> {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(CSS); m; m = re.exec(CSS)) {
    if (m[1].trim() !== selector) continue;
    const out: Record<string, string> = {};
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim().replace(/\s+/g, ' ');
    }
    return out;
  }
  throw new Error(`no rule for ${selector}`);
}

type Rgb = [number, number, number];
const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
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
const DEEP_85 = 'rgba(10, 23, 33, 0.85)';
const SNOW = '#f2f6f8';
const RIME_35 = '1px solid rgba(147, 169, 181, 0.35)';
const RING = '2px solid #ff7a33';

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

  test('dark background at 85% opacity, snow text, a 1 px rime border', () => {
    const r = rule(BUTTON);
    expect(r.background).toBe(DEEP_85);
    expect(r.color).toBe(SNOW);
    expect(r.border).toBe(RIME_35);
  });

  test('each button is a 44 by 44 px touch target', () => {
    const r = rule(BUTTON);
    for (const p of ['width', 'height', 'min-width', 'min-height']) expect(r[p]).toBe('44px');
    expect(r.padding).toBe('0');
    expect(r['box-sizing']).toBe('border-box');
  });

  test('keyboard focus shows a 2 px orange ring above the other button', () => {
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

  test('dark box, snow text, rime border, text at least 12 px', () => {
    const r = rule(CREDIT);
    expect(r.background).toBe(DEEP_85);
    expect(r.color).toBe(SNOW);
    expect(r.border).toBe(RIME_35);
    expect(Number(/(\d+)px/.exec(r.font)![1])).toBeGreaterThanOrEqual(12);
    expect(rule(`${CREDIT} a`).color).toBe(SNOW);
    expect(rule(`${CREDIT} a:focus-visible`).outline).toBe(RING);
  });

  test('snow text on the 85% box passes WCAG AA (4.5 to 1) over a white or black map', () => {
    for (const under of [hex('#ffffff'), hex('#000000'), hex('#e9eef0')]) {
      const box = over(hex('#0a1721'), 0.85, under);
      expect(contrast(hex(SNOW), box)).toBeGreaterThan(4.5);
    }
  });
});

describe('map canvas focus', () => {
  test('a ring element after the canvas shows keyboard focus in orange', () => {
    expect(rule(`.${MAP_CLASSES.canvas}:focus-visible + .${MAP_CLASSES.focusRing}`)['box-shadow'])
      .toBe('inset 0 0 0 2px #ff7a33');
    expect(rule(`.${MAP_CLASSES.focusRing}`)['pointer-events']).toBe('none');
    // The ring must come straight after the canvas for the + selector to match.
    expect(SOURCE.indexOf('el.appendChild(canvas)')).toBeLessThan(SOURCE.indexOf('el.appendChild(focusRing)'));
    expect(SOURCE.indexOf('el.appendChild(focusRing)')).toBeLessThan(SOURCE.indexOf('el.appendChild(credit)'));
  });
});
