// The static <head> of index.html and the files in public/ that the published site needs.
// A link card (chat apps, Devpost) reads only the static HTML, and GitHub Pages serves the
// site under /<repo>/, so every path must start with "./".
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { NAME } from '../../src/brand';
import { readRepo, tokens } from './css';

const html = readRepo('index.html');
const head = html.slice(0, html.indexOf('</head>'));

function publicFile(name: string): string {
  return fileURLToPath(new URL(`../../public/${name}`, import.meta.url));
}

function meta(attr: 'name' | 'property', key: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<meta\\s+${attr}="${key.replace(/[:.]/g, '\\$&')}"\\s+content="([^"]*)"`, 'g');
  for (const m of head.matchAll(re)) out.push(m[1]);
  return out;
}

function pngSize(name: string): { width: number; height: number } {
  const b = readFileSync(publicFile(name));
  expect(b.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

describe('index.html head', () => {
  test('the static title is the product name, the same one the app sets at run time', () => {
    expect(head).toMatch(/<title>Nilas<\/title>/);
    expect(NAME).toBe('Nilas');
    expect(meta('property', 'og:title')).toEqual(['Nilas']);
    expect(meta('name', 'twitter:title')).toEqual(['Nilas']);
  });

  test('one description, the same in the page, og and twitter tags', () => {
    const d = meta('name', 'description');
    expect(d).toHaveLength(1);
    expect(meta('property', 'og:description')).toEqual(d);
    expect(meta('name', 'twitter:description')).toEqual(d);
    expect(d[0]).toContain('Drill a hole and measure the ice before you walk on it.');
  });

  test('the link-preview image is 1200x630 with its size, type and a large card', () => {
    expect(meta('property', 'og:image')).toEqual(['./social.png']);
    expect(meta('name', 'twitter:image')).toEqual(['./social.png']);
    expect(meta('property', 'og:image:width')).toEqual(['1200']);
    expect(meta('property', 'og:image:height')).toEqual(['630']);
    expect(meta('property', 'og:image:type')).toEqual(['image/png']);
    expect(meta('name', 'twitter:card')).toEqual(['summary_large_image']);
    expect(pngSize('social.png')).toEqual({ width: 1200, height: 630 });
    expect(meta('property', 'og:image:alt')[0]).toMatch(/\S/);
    expect(meta('name', 'twitter:image:alt')).toEqual(meta('property', 'og:image:alt'));
  });

  test('the favicon and touch icon exist and are named with "./" paths', () => {
    const links = [...head.matchAll(/<link\s+rel="(icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)];
    expect(links.map((m) => m[2]).sort()).toEqual(['./apple-touch-icon.png', './favicon.ico', './favicon.svg']);
    for (const m of links) expect(existsSync(publicFile(m[2].slice(2)))).toBe(true);
    expect(readFileSync(publicFile('favicon.svg'), 'utf8')).toMatch(/^<svg[\s>]|<svg[\s>]/);
    expect(pngSize('apple-touch-icon.png')).toEqual({ width: 180, height: 180 });
  });

  test('the site installs from the browser: the manifest names icons that exist at their stated sizes', () => {
    expect(head).toMatch(/<link rel="manifest" href="\.\/manifest\.webmanifest" \/>/);
    const m = JSON.parse(readFileSync(publicFile('manifest.webmanifest'), 'utf8'));
    expect(m).toMatchObject({ name: NAME, short_name: NAME, start_url: './', scope: './', display: 'standalone' });
    // One description everywhere, with the action in it.
    expect(m.description).toBe(meta('name', 'description')[0]);
    // The colours are tokens: a page and a bar in the page's own white.
    expect([m.background_color, m.theme_color]).toEqual([tokens().get('--c-page'), tokens().get('--c-page')]);
    for (const i of m.icons) {
      expect(i.src).toMatch(/^\.\//);
      const n = Number(i.sizes.split('x')[0]);
      expect(pngSize(i.src.slice(2))).toEqual({ width: n, height: n });
    }
    expect(m.icons.map((i: { sizes: string; purpose: string }) => `${i.sizes} ${i.purpose}`)).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);
  });

  test('the tab icon uses only the palette in tokens.css', () => {
    const palette = new Set([...tokens().values()].filter((v) => v.startsWith('#')));
    for (const c of readFileSync(publicFile('favicon.svg'), 'utf8').match(/#[0-9a-f]{3,8}\b/gi) ?? []) expect(palette.has(c), c).toBe(true);
  });

  test('every src, href and content path in the head is relative ("./"), never from the root', () => {
    for (const m of html.matchAll(/(?:src|href|content)="(\/[^"]*)"/g)) {
      throw new Error(`root path ${m[1]} 404s under /<repo>/ on GitHub Pages`);
    }
  });

  test('public/404.html exists and links back to the home page', () => {
    const page = readFileSync(publicFile('404.html'), 'utf8');
    expect(page).toMatch(/<title>Nilas/);
    expect(page).toMatch(/<a id="home" href="\.\/">/);
  });

  test('no head text says "safe" or uses a dash or arrow', () => {
    const text = [...head.matchAll(/(?:content|alt)="([^"]*)"|<title>([^<]*)</g)].map((m) => m[1] ?? m[2]).join(' ');
    expect(text).not.toMatch(/\bsafe/i);
    expect(text).not.toMatch(/[\u2013\u2014\u2192]/);
  });
});
