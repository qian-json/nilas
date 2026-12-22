// The link-preview image, the icons and the <head> lines in scripts/deploy/site/,
// drawn by scripts/deploy/art/draw.py from scripts/deploy/art/words.json.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { checkDist, headTags } from '../../scripts/deploy/dist';
import { runFinalize } from '../../scripts/deploy/finish';

const root = resolve(__dirname, '../..');
const site = join(root, 'scripts/deploy/site');
const words = JSON.parse(readFileSync(join(root, 'scripts/deploy/art/words.json'), 'utf8')) as {
  title: string;
  sentence: string;
  description: string;
  alt: string;
};
const tagsHtml = readFileSync(join(site, 'tags.html'), 'utf8');

/** The files ui-base copies into public/. 404.html is written by scripts/deploy/finalize.ts. */
const PUBLIC_FILES = ['social.png', 'favicon.svg', 'favicon.ico', 'apple-touch-icon.png'];

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Width, height and colour type from a PNG's IHDR chunk. */
function pngInfo(buf: Buffer): { width: number; height: number; colourType: number } {
  expect(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
  expect(buf.toString('latin1', 12, 16)).toBe('IHDR');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colourType: buf[25] };
}

/** The image sizes inside an .ico file. */
function icoSizes(buf: Buffer): number[] {
  expect(buf.readUInt16LE(0)).toBe(0);
  expect(buf.readUInt16LE(2)).toBe(1);
  const n = buf.readUInt16LE(4);
  const sizes: number[] = [];
  for (let i = 0; i < n; i++) {
    const e = 6 + i * 16;
    const w = buf[e] || 256;
    const h = buf[e + 1] || 256;
    expect(w).toBe(h);
    const size = buf.readUInt32LE(e + 8);
    const offset = buf.readUInt32LE(e + 12);
    expect(offset + size).toBeLessThanOrEqual(buf.length);
    sizes.push(w);
  }
  return sizes.sort((a, b) => a - b);
}

// A short copy of the wording guard in tests/ui/words.test.ts (notes/wording.md), for text that
// lives outside the app: the words on the image and in the <head> lines.
const HOLD_WORDS = /safe|\bsolid\b|good to go|\btrust|guarantee/i;
const OK_LY = new Set(['only', 'early', 'daily', 'hourly', 'nightly', 'weekly']);
const HYPE = /\b(magic|magical|stunning|powerful|seamless|amazing|awesome|incredible|beautiful|ultimate|maybe|mystery|just|simply|really|truly|very)\b/i;

function wordingProblems(text: string): string[] {
  const out: string[] = [];
  if (HOLD_WORDS.test(text)) out.push('says the ice will hold');
  if (/[—–]/.test(text)) out.push('dash');
  if (/[→←⇒]|->/.test(text)) out.push('arrow');
  if (/…|\.\.\./.test(text)) out.push('ellipsis');
  if (/~/.test(text)) out.push('tilde');
  if (HYPE.test(text)) out.push(`hype or filler "${text.match(HYPE)?.[0]}"`);
  for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) if (/^[a-z]{2,}ly$/.test(w) && !OK_LY.has(w)) out.push(`-ly word "${w}"`);
  for (const caps of text.match(/\b[A-Z]{4,}\b/g) ?? []) out.push(`all capitals "${caps}"`);
  return out;
}

function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (w === 'nilas' || w.length <= 3) return 1;
  const core = w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  return Math.max(1, (core.match(/[aeiouy]{1,2}/g) ?? []).length);
}

function gradeLevel(sentence: string): number {
  const ws = sentence.match(/[A-Za-z0-9][A-Za-z0-9'-]*/g) ?? [];
  const syl = ws.reduce((a, w) => a + syllables(w), 0);
  return 0.39 * ws.length + (11.8 * syl) / ws.length - 15.59;
}

const sentences = (text: string) => text.match(/[^.!?]+[.!?]/g)?.map((s) => s.trim()) ?? [];

describe('words on the image and in the <head> lines', () => {
  test('the wording guard copy catches the patterns it checks', () => {
    expect(wordingProblems('Nilas says the ice is safe.')).toContain('says the ice will hold');
    expect(wordingProblems('Nilas estimates ice quickly.')).toContain('-ly word "quickly"');
    expect(wordingProblems('A stunning estimate.')).toContain('hype or filler "stunning"');
    expect(wordingProblems('THIN ice — now')).toEqual(expect.arrayContaining(['dash', 'all capitals "THIN"']));
    expect(gradeLevel('Do not walk on this ice.')).toBeLessThan(7);
  });

  test.each(Object.entries(words))('%s follows the wording rules', (_key, text) => {
    expect(wordingProblems(text)).toEqual([]);
    for (const s of sentences(text)) expect(gradeLevel(s), s).toBeLessThanOrEqual(7);
  });

  test('the title is the product name and the image has one sentence and no numbers', () => {
    expect(words.title).toBe('Nilas');
    expect(sentences(words.sentence)).toHaveLength(1);
    expect(words.sentence).toMatch(/^Nilas estimates /);
    expect(words.sentence).not.toMatch(/\d/);
    expect(words.alt).not.toMatch(/\d/);
  });

  test('the description says the answer is an estimate and tells the reader to measure', () => {
    expect(words.description.startsWith(words.sentence)).toBe(true);
    expect(words.description).toContain('estimate');
    expect(words.description).toContain('measure the ice before you walk on it');
  });
});

describe('the image files', () => {
  test('social.png is a 1200 x 630 PNG with no transparency, small enough for link previews', () => {
    const buf = readFileSync(join(site, 'social.png'));
    expect(pngInfo(buf)).toEqual({ width: 1200, height: 630, colourType: 2 });
    expect(buf.length).toBeLessThan(300_000);
  });

  test('social.svg is the same size, has the alt text, and draws its words as outlines', () => {
    const svg = readFileSync(join(site, 'social.svg'), 'utf8');
    expect(svg).toMatch(/<svg[^>]*width="1200" height="630" viewBox="0 0 1200 630"/);
    expect(svg).toContain(`<desc>${words.alt}</desc>`);
    expect(svg).not.toMatch(/<text\b|font-family|href=/);
  });

  test('apple-touch-icon.png is a 180 x 180 square with no transparency', () => {
    expect(pngInfo(readFileSync(join(site, 'apple-touch-icon.png')))).toEqual({ width: 180, height: 180, colourType: 2 });
  });

  test('favicon.ico holds 16, 32 and 48 px images', () => {
    expect(icoSizes(readFileSync(join(site, 'favicon.ico')))).toEqual([16, 32, 48]);
  });

  test('favicon.svg is square, self-contained and has no text', () => {
    const svg = readFileSync(join(site, 'favicon.svg'), 'utf8');
    expect(svg).toMatch(/<svg[^>]*viewBox="0 0 64 64"/);
    expect(svg).not.toMatch(/<text\b|href=|<script/);
    expect(statSync(join(site, 'favicon.svg')).size).toBeLessThan(10_000);
  });
});

describe('tags.html', () => {
  const tags = headTags(`<head>${tagsHtml}</head>`);
  const meta = (key: string) =>
    tags.find((t) => t.tag === 'meta' && (t.attrs.property === key || t.attrs.name === key))?.attrs.content;

  test('names the title, the description and the preview image the way link previews read them', () => {
    expect(tagsHtml).toContain(`<title>${words.title}</title>`);
    expect(meta('description')).toBe(words.description);
    expect(meta('og:title')).toBe(words.title);
    expect(meta('og:description')).toBe(words.description);
    expect(meta('og:type')).toBe('website');
    expect(meta('og:image')).toBe('./social.png');
    expect(meta('og:image:width')).toBe('1200');
    expect(meta('og:image:height')).toBe('630');
    expect(meta('og:image:alt')).toBe(words.alt);
    expect(meta('twitter:card')).toBe('summary_large_image');
    expect(meta('twitter:title')).toBe(words.title);
    expect(meta('twitter:description')).toBe(words.description);
    expect(meta('twitter:image')).toBe('./social.png');
    expect(meta('twitter:image:alt')).toBe(words.alt);
  });

  test('every file it names starts with "./" and is in scripts/deploy/site/', () => {
    const paths = tags.flatMap((t) => [t.attrs.href, t.tag === 'meta' && /image$/.test(t.attrs.property ?? t.attrs.name ?? '') ? t.attrs.content : undefined])
      .filter((p): p is string => !!p);
    expect(paths.sort()).toEqual(['./apple-touch-icon.png', './favicon.ico', './favicon.svg', './social.png', './social.png']);
    for (const p of paths) expect(existsSync(join(site, p)), p).toBe(true);
  });

  test('a built site with these files and lines in index.html passes the dist check', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nilas-art-'));
    made.push(dir);
    for (const f of PUBLIC_FILES) copyFileSync(join(site, f), join(dir, f));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'assets/index.js'), 'export {};\n');
    writeFileSync(
      join(dir, 'index.html'),
      `<!doctype html><html lang="en"><head><meta charset="utf-8" />\n${tagsHtml}<script type="module" src="./assets/index.js"></script></head><body></body></html>`,
    );
    const quiet = { log: () => {}, error: () => {} };
    expect(runFinalize([dir], { SITE_URL: 'https://someone.github.io/nilas' }, quiet)).toBe(0);
    expect(checkDist(dir, undefined, { url: 'https://someone.github.io/nilas/', basePath: '/nilas/' })).toEqual([]);
    rmSync(join(dir, 'social.png'));
    expect(checkDist(dir).length).toBeGreaterThan(0);
  });
});
