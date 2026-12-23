// Helpers for tests that read the style sheets as text (the tests run without a browser).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const STYLE_FILES = ['tokens.css', 'base.css', 'chart.css', 'landing.css', 'desktop.css', 'mobile.css'] as const;

/** Reads a file relative to the repository root. */
export function readRepo(path: string): string {
  return readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
}

export function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** The custom properties declared in tokens.css, name (with --) to raw value. */
export function tokens(): Map<string, string> {
  const css = stripComments(readRepo('src/app/style/tokens.css'));
  const out = new Map<string, string>();
  for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1], m[2].trim().replace(/\s+/g, ' '));
  return out;
}

/** Replaces every var(--name) with its value from tokens.css, repeatedly, until none are left. */
export function resolve(value: string, map = tokens()): string {
  let v = value;
  for (let i = 0; i < 10 && v.includes('var(--'); i++) {
    v = v.replace(/var\((--[\w-]+)\)/g, (whole, name: string) => map.get(name) ?? whole);
  }
  return v;
}

/** The declarations of the rule whose selector is exactly `selector`, as a property map. */
export function rule(css: string, selector: string): Record<string, string> {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  const text = stripComments(css);
  for (let m = re.exec(text); m; m = re.exec(text)) {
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

export type Rgba = [number, number, number, number];

/** Parses #rrggbb, #rgb or color-mix(in srgb, <colour> N%, transparent) into r, g, b (0 to 255) and alpha. */
export function colour(value: string): Rgba {
  const v = value.trim();
  const mix = /^color-mix\(in srgb,\s*(.+?)\s+([\d.]+)%,\s*transparent\)$/.exec(v);
  if (mix) {
    const [r, g, b, a] = colour(mix[1]);
    return [r, g, b, a * (Number(mix[2]) / 100)];
  }
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1) as Rgba;
  }
  throw new Error(`not a colour this helper reads: ${value}`);
}
