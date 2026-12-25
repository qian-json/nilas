// The style sheets: tokens.css holds every literal colour and the type scale; base.css holds
// shared components; desktop.css and mobile.css hold layout and nothing outside their width.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { colour, readRepo, resolve, STYLE_FILES, stripComments, tokens } from './css';

const SHEETS = Object.fromEntries(STYLE_FILES.map((f) => [f, readRepo(`src/app/style/${f}`)])) as Record<
  (typeof STYLE_FILES)[number],
  string
>;
const MAP_CSS = readRepo('src/app/map/map.css');
const COLOUR_LITERAL = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i;

describe('style files', () => {
  test('src/app/style holds exactly these sheets', () => {
    const dir = fileURLToPath(new URL('../../src/app/style/', import.meta.url));
    expect(readdirSync(dir).sort()).toEqual([...STYLE_FILES].sort());
  });

  test('main.ts imports them in that order', () => {
    const main = readRepo('src/main.ts');
    const at = STYLE_FILES.map((f) => main.indexOf(`import './app/style/${f}';`));
    for (const i of at) expect(i).toBeGreaterThanOrEqual(0);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  test('no colour literal outside tokens.css, comments included', () => {
    for (const [name, css] of [['base.css', SHEETS['base.css']], ['desktop.css', SHEETS['desktop.css']], ['landing.css', SHEETS['landing.css']],
      ['mobile.css', SHEETS['mobile.css']], ['map.css', MAP_CSS]] as const) {
      const hit = css.split('\n').find((line) => COLOUR_LITERAL.test(line));
      expect(hit, `${name}: ${hit}`).toBeUndefined();
    }
  });

  test('the palette is the seven Wada colours of notes/design.md, white and a near-white ground', () => {
    const t = tokens();
    const palette = [...t].filter(([k, v]) => k.startsWith('--c-') && v.startsWith('#'));
    expect(Object.fromEntries(palette)).toEqual({
      '--c-water': '#064f6e',
      '--c-ice': '#a7d4e4',
      '--c-reed': '#c2ae93',
      '--c-stop': '#da525d',
      '--c-drill': '#f99d1b',
      '--c-pale': '#f5ecc2',
      '--c-ink': '#03293a',
      '--c-page': '#ffffff',
      '--c-frost': '#eaf5f9',
    });
    // Every other colour token is one of these at an opacity.
    for (const [k, v] of t) {
      if (!k.startsWith('--c-') || v.startsWith('#')) continue;
      expect(v, k).toMatch(/^color-mix\(in srgb, var\(--c-[\w-]+\) \d+%, transparent\)$/);
    }
  });

  /** WCAG contrast of two palette colours. */
  function contrast(a: string, b: string): number {
    const lum = (name: string) => {
      const c = colour(resolve(`var(--c-${name})`)).slice(0, 3).map((v) => v / 255);
      const [x, y, z] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * x + 0.7152 * y + 0.0722 * z;
    };
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }

  test('text is readable on every field', () => {
    for (const [text, ground] of [['ink', 'page'], ['ink', 'frost'], ['ink', 'pale'], ['ink', 'drill'], ['page', 'water'], ['water', 'page'], ['water', 'frost']]) {
      expect(contrast(text, ground), `${text} on ${ground}`).toBeGreaterThan(4.5);
    }
    // White on the red field passes for large text only (3 to 1), so every line there is 20 px bold or larger.
    expect(contrast('page', 'stop')).toBeGreaterThan(3);
    const base = stripComments(SHEETS['base.css']);
    for (const sel of ['back', 'copied', 'lake-name', 'answer', 'range', 'sub']) {
      const body = new RegExp(`\\n\\.${sel} \\{([^}]*)\\}`).exec(base)?.[1] ?? '';
      expect(body, sel).toMatch(/var\(--t-(title|figure|display|answer)\)/);
      expect(body, sel).toMatch(/var\(--w-(strong|sign)\)/);
    }
  });

  test('red and yellow orange are never text colours', () => {
    for (const css of [...Object.values(SHEETS), MAP_CSS]) {
      expect(stripComments(css)).not.toMatch(/(?<![\w-])color:\s*var\(--c-(stop|drill|reed)\)/);
    }
  });
});

describe('type scale', () => {
  const t = tokens();
  const steps = [...t.keys()].filter((k) => k.startsWith('--t-'));

  test('five sizes, one for the answer, and three for the home screen', () => {
    expect(steps).toEqual(['--t-small', '--t-body', '--t-title', '--t-figure', '--t-display', '--t-answer', '--t-mark', '--t-toll', '--t-hero']);
  });

  test('the largest size is for one number: the deaths', () => {
    const all = Object.values(SHEETS).map(stripComments).join('\n');
    expect(all.match(/font[^;:]*:[^;}]*var\(--t-toll\)/g)).toHaveLength(1);
    expect(all).toMatch(/\.land-fall strong \{[^}]*var\(--t-toll\)/);
  });

  test('every font size in the sheets is a token', () => {
    for (const css of [...Object.values(SHEETS), MAP_CSS]) {
      const text = stripComments(css);
      for (const m of text.matchAll(/font-size\s*:\s*([^;}]+)/g)) {
        expect(m[1].trim()).toMatch(/^var\(--t-(small|body|title|figure|display|answer|mark|toll|hero)\)$/);
      }
      // The font shorthand must name a size token too (or inherit the parent's).
      for (const m of text.matchAll(/(?<![\w-])font\s*:\s*([^;}]+)/g)) {
        if (m[1].trim() === 'inherit') continue;
        expect(m[1]).toMatch(/var\(--t-(small|body|title|figure|display|answer|mark|toll|hero)\)/);
      }
    }
  });

  test('the smallest size is 14 px and body text is 17 px (phones do not zoom into the search box)', () => {
    expect(resolve('var(--t-small)')).toBe('0.875rem');
    expect(parseFloat(resolve('var(--t-body)')) * 16).toBe(17);
  });
});

describe('every var() has a definition', () => {
  // Custom properties set from TypeScript with setVars: the keys of its object, in every file under src/app/ui.
  const uiDir = fileURLToPath(new URL('../../src/app/ui/', import.meta.url));
  const uiFiles = readdirSync(uiDir).filter((f) => f.endsWith('.ts'));
  const fromTs = new Set<string>();
  for (const file of uiFiles) {
    for (const m of readRepo(`src/app/ui/${file}`).matchAll(/'(--[\w-]+)'\s*:/g)) fromTs.add(m[1]);
  }

  test('the TypeScript scan finds the properties the components set', () => {
    for (const name of ['--walk', '--hi', '--lo', '--snow', '--h-low', '--h-high', '--h-min-n']) {
      expect(fromTs.has(name), name).toBe(true);
    }
  });
  const all = [...Object.values(SHEETS), MAP_CSS].map(stripComments);
  const declared = new Set<string>(fromTs);
  for (const css of all) for (const m of css.matchAll(/(--[\w-]+)\s*:/g)) declared.add(m[1]);

  test('no var() names a property nobody sets', () => {
    for (const css of all) {
      for (const m of css.matchAll(/var\((--[\w-]+)/g)) expect(declared.has(m[1]), m[1]).toBe(true);
    }
  });

  test('palette names never clash with the numbers the flat cut and the bars set', () => {
    for (const name of fromTs) expect(tokens().has(name), name).toBe(false);
  });
});

describe('layout files', () => {
  /** The queries of the top-level @media blocks, or null when a rule sits outside them. */
  function mediaBlocks(css: string): string[] | null {
    let text = stripComments(css).trim();
    const out: string[] = [];
    while (text) {
      const head = /^@media ([^{]+) \{/.exec(text);
      if (!head) return null;
      out.push(head[1]);
      let depth = 0;
      let i = 0;
      for (; i < text.length; i++) {
        if (text[i] === '{') depth++;
        else if (text[i] === '}' && --depth === 0) break;
      }
      text = text.slice(i + 1).trim();
    }
    return out;
  }

  test('desktop.css applies at 1024 px and wider, and to tablets held upright', () => {
    expect(mediaBlocks(SHEETS['desktop.css'])).toEqual([
      '(min-width: 1024px)', '(min-width: 768px) and (max-width: 1023.98px) and (min-height: 960px)',
    ]);
  });

  test('mobile.css applies only under 1024 px', () => {
    expect(mediaBlocks(SHEETS['mobile.css'])).toEqual(['(max-width: 1023.98px)']);
  });

  test('base.css has no width media query', () => {
    expect(stripComments(SHEETS['base.css'])).not.toMatch(/@media[^{]*width/);
  });

  test('every kind of button and link has a hover state, and it is not the colour it already had', () => {
    const over = [...Object.values(SHEETS).map(stripComments).join('\n').matchAll(/([^{}]*:hover[^{}]*)\{([^}]*)\}/g)];
    for (const kind of ['.btn', '.icon-btn', '.clear', '.back', '.save', '.sheet-close', '.link', '.to-today', '.recent button', '.map-open', '.go', '.locate', '.results button', '.row-more', '.hang-lake']) {
      expect(over.some((m) => m[1]!.includes(kind)), kind).toBe(true);
    }
    const btn = over.find((m) => m[1]!.includes('.btn:not(.primary)'))!;
    expect(btn[2]).not.toContain('background: var(--c-page)');
  });

  test('nothing is fixed over the page: the notice is part of it', () => {
    for (const css of Object.values(SHEETS)) expect(stripComments(css)).not.toMatch(/position:\s*fixed/);
  });

  test('reduced motion stops animations and transitions', () => {
    expect(stripComments(SHEETS['base.css'])).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });

  test('durations come from tokens', () => {
    for (const css of [...Object.values(SHEETS), MAP_CSS]) {
      for (const m of stripComments(css).matchAll(/(?:transition|animation)\s*:\s*([^;}]+)/g)) {
        // A fallback inside var(), such as var(--settle, 0s), is allowed.
        expect(m[1].replace(/var\([^)]*\)/g, ''), m[0]).not.toMatch(/\d+m?s\b/);
      }
    }
  });
});

describe('the answer comes first', () => {
  const base = stripComments(SHEETS['base.css']);
  const sheets = STYLE_FILES.map((f) => stripComments(SHEETS[f])).join('\n');

  test('the answer has the largest size, which no other element uses', () => {
    expect(/\n\.answer \{([^}]*)\}/.exec(base)?.[1]).toContain('var(--t-answer)');
    expect(sheets.match(/var\(--t-answer\)/g)).toHaveLength(1);
    expect(sheets).not.toMatch(/\.answer[^{]*\{[^}]*display:\s*none/);
  });

  test('the field colour follows the answer: red, yellow orange, water blue, and no colour without one', () => {
    for (const tone of ['stop', 'drill', 'water']) {
      expect(base).toContain(`.field[data-tone='${tone}'] { background: var(--c-${tone});`);
    }
    expect(base).toMatch(/\n\.field \{ background: var\(--c-frost\)/);
  });

  test('the page order is the reading order: no sheet reorders it, and the notice is under the answer and its reason', () => {
    expect(sheets).not.toMatch(/(?<![\w-])order:/);
    expect(readRepo('src/app/ui/lakeView.ts')).toContain('field.el, lead.el, picture, steps.el, map.el, more.el');
    expect(readRepo('src/app/ui/lead.ts')).toContain("{ class: 'lead' }, reason, notes, h('p', { class: 'notice' }, WORDS.estimateShort), badge)");
  });

  test('no sheet hides or cuts the notice, the reason, the warnings or the credits', () => {
    for (const m of sheets.matchAll(/([^{}]*)\{([^}]*)\}/g)) {
      if (!/\.(notice|reason|notes|badge|steps|credit-line|range|sub)\b/.test(m[1])) continue;
      expect(m[2], m[1]).not.toMatch(/display:\s*none|line-clamp|overflow:\s*hidden|text-overflow/);
    }
  });

  test('links are underlined and the credit line uses the small size', () => {
    expect(/\na \{([^}]*)\}/.exec(base)?.[1]).toContain('text-decoration: underline');
    expect(/\n\.credit-line \{([^}]*)\}/.exec(base)?.[1]).toContain('font-size: var(--t-small)');
  });
});
