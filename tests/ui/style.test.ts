// The style sheets: tokens.css holds every literal colour and the type scale; base.css holds
// shared components; desktop.css and mobile.css hold layout and nothing outside their width.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { readRepo, resolve, STYLE_FILES, stripComments, tokens } from './css';

const SHEETS = Object.fromEntries(STYLE_FILES.map((f) => [f, readRepo(`src/app/style/${f}`)])) as Record<
  (typeof STYLE_FILES)[number],
  string
>;
const MAP_CSS = readRepo('src/app/map/map.css');
const COLOUR_LITERAL = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i;

describe('style files', () => {
  test('src/app/style holds exactly the four sheets', () => {
    const dir = fileURLToPath(new URL('../../src/app/style/', import.meta.url));
    expect(readdirSync(dir).sort()).toEqual([...STYLE_FILES].sort());
  });

  test('main.ts imports tokens, base, desktop and mobile in that order', () => {
    const main = readRepo('src/main.ts');
    const at = STYLE_FILES.map((f) => main.indexOf(`import './app/style/${f}';`));
    for (const i of at) expect(i).toBeGreaterThanOrEqual(0);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  test('no colour literal outside tokens.css, comments included', () => {
    for (const [name, css] of [['base.css', SHEETS['base.css']], ['desktop.css', SHEETS['desktop.css']],
      ['mobile.css', SHEETS['mobile.css']], ['map.css', MAP_CSS]] as const) {
      const hit = css.split('\n').find((line) => COLOUR_LITERAL.test(line));
      expect(hit, `${name}: ${hit}`).toBeUndefined();
    }
  });

  test('the palette is the six colours of design concept A', () => {
    const t = tokens();
    const palette = [...t].filter(([k, v]) => k.startsWith('--c-') && v.startsWith('#'));
    expect(Object.fromEntries(palette)).toEqual({
      '--c-deep': '#0a1721',
      '--c-black-ice': '#2f5a6a',
      '--c-white-ice': '#c7d5dc',
      '--c-snow': '#f2f6f8',
      '--c-rime': '#93a9b5',
      '--c-flare': '#ff7a33',
    });
    // Every other colour token is one of the six at an opacity.
    for (const [k, v] of t) {
      if (!k.startsWith('--c-') || v.startsWith('#')) continue;
      expect(v, k).toMatch(/^color-mix\(in srgb, var\(--c-[\w-]+\) \d+%, transparent\)$/);
    }
  });
});

describe('type scale', () => {
  const t = tokens();
  const steps = [...t.keys()].filter((k) => k.startsWith('--t-'));

  test('five sizes', () => {
    expect(steps).toEqual(['--t-small', '--t-body', '--t-title', '--t-figure', '--t-display']);
  });

  test('every font size in the sheets is one of the five', () => {
    for (const css of [...Object.values(SHEETS), MAP_CSS]) {
      const text = stripComments(css);
      for (const m of text.matchAll(/font-size\s*:\s*([^;}]+)/g)) {
        expect(m[1].trim()).toMatch(/^var\(--t-(small|body|title|figure|display)\)$/);
      }
      // The font shorthand must name a size token too (or inherit the parent's).
      for (const m of text.matchAll(/(?<![\w-])font\s*:\s*([^;}]+)/g)) {
        if (m[1].trim() === 'inherit') continue;
        expect(m[1]).toMatch(/var\(--t-(small|body|title|figure|display)\)/);
      }
    }
  });

  test('the smallest size is at least 12 px and body text is 16 px (phones do not zoom into the search box)', () => {
    expect(resolve('var(--t-small)')).toBe('0.8125rem');
    expect(resolve('var(--t-body)')).toBe('1rem');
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
    for (const name of ['--bar', '--walk', '--x', '--hi', '--lo', '--from', '--settle', '--snow', '--white', '--clear']) {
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

  test('palette names never clash with the numbers the flat cut sets (--snow, --white)', () => {
    for (const name of fromTs) expect(tokens().has(name), name).toBe(false);
  });
});

describe('layout files', () => {
  /** True when every rule in css sits inside one top-level @media block with this query. */
  function allInside(css: string, query: string): boolean {
    const text = stripComments(css).trim();
    if (!text.startsWith(`@media ${query} {`)) return false;
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}' && --depth === 0) return text.slice(i + 1).trim() === '';
    }
    return false;
  }

  test('desktop.css applies only at 960 px and wider', () => {
    expect(allInside(SHEETS['desktop.css'], '(min-width: 960px)')).toBe(true);
  });

  test('mobile.css applies only under 960 px', () => {
    expect(allInside(SHEETS['mobile.css'], '(max-width: 959.98px)')).toBe(true);
  });

  test('base.css has no width media query', () => {
    expect(stripComments(SHEETS['base.css'])).not.toMatch(/@media[^{]*width/);
  });

  test('the layout reserves the measured footer height, not a fixed one', () => {
    expect(stripComments(SHEETS['base.css'])).toMatch(/\.screen \{[^}]*padding-bottom: var\(--foot\)/);
    expect(stripComments(SHEETS['desktop.css'])).toContain('height: calc(100dvh - var(--foot))');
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

describe('the readout (UB3)', () => {
  const base = stripComments(SHEETS['base.css']);
  const mobile = stripComments(SHEETS['mobile.css']);
  const order = (sel: string) => Number(new RegExp(`\\${sel} \\{ order: (\\d+);`).exec(mobile)?.[1]);

  test('the one-line answer shows on every layout, at the largest size on the lake screen', () => {
    const rule = /\n\.short \{([^}]*)\}/.exec(base)?.[1] ?? '';
    expect(rule).toContain('font-size: var(--t-figure)');
    expect(rule).not.toMatch(/display:\s*none/);
    for (const sheet of [SHEETS['desktop.css'], mobile]) expect(sheet).not.toMatch(/\.short[^{]*\{[^}]*display:\s*none/);
  });

  test('flare marks only the "not yet" answer; the full sentences are body text', () => {
    const flareRules = [...base.matchAll(/([^{}]+)\{[^}]*color: var\(--c-flare\)/g)].map((m) => m[1].trim());
    expect(flareRules).toContain(".short[data-verdict='not-yet']");
    expect(flareRules.some((r) => r.includes('.verdict'))).toBe(false);
    expect(/\n\.verdict \{([^}]*)\}/.exec(base)?.[1]).toContain('font-weight: var(--w-body)');
  });

  test('on phones: name, answer, band, then the ice, then the full sentences', () => {
    const o = ['.title', '.short', '.band', '.stage', '.strip', '.when', '.verdict', '.freeze'].map(order);
    for (const n of o) expect(Number.isFinite(n)).toBe(true);
    expect([...o].sort((a, b) => a - b)).toEqual(o);
  });

  test('the band figures use tabular numbers', () => {
    expect(/\.band-cells dd \{([^}]*)\}/.exec(base)?.[1]).toContain('font-variant-numeric: tabular-nums');
  });
});

describe('room for the full answer and the credits (UB-integrate-wiring)', () => {
  const sheets = STYLE_FILES.map((f) => stripComments(SHEETS[f])).join('\n');
  const mobile = stripComments(SHEETS['mobile.css']);
  const order = (sel: string) => Number(new RegExp(`\\${sel} \\{ order: (\\d+);`).exec(mobile)?.[1]);

  test('no sheet limits the height of the full answer or clamps its lines', () => {
    const rules = [...sheets.matchAll(/([^{}]*\.verdict[^{}]*)\{([^}]*)\}/g)].map((m) => m[2]);
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) {
      expect(r).not.toMatch(/(^|[;\s])(max-)?height:/);
      expect(r).not.toMatch(/line-clamp|overflow:\s*hidden|text-overflow|white-space:\s*nowrap/);
    }
  });

  test('on phones the full answer spans the text column', () => {
    expect(/\.verdict \{ order: 7;([^}]*)\}/.exec(mobile)?.[1]).toContain('max-width: none');
  });

  test('on phones the credits come last, after the map', () => {
    expect(order('.credits')).toBeGreaterThan(order('.map'));
  });

  test('credit links stay underlined and the credits use the small size', () => {
    const base = stripComments(SHEETS['base.css']);
    expect(/\n\.credits a \{([^}]*)\}/.exec(base)?.[1]).toContain('text-decoration: underline');
    expect(/\n\.credits \{([^}]*)\}/.exec(base)?.[1]).toContain('font-size: var(--t-small)');
  });
});
