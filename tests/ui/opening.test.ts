// The opening of the first screen (landing.css, hero.ts): everything in it has an entrance and is there in time.
import { describe, expect, test } from 'vitest';
import { readRepo, stripComments } from './css';

const css = stripComments(readRepo('src/app/style/landing.css'));
const tokens = readRepo('src/app/style/tokens.css');
const ms = (name: string) => Number(new RegExp(`--${name}: (\\d+)ms`).exec(tokens)?.[1]);

describe('the opening of the first screen', () => {
  test('each thing has an entrance of its own', () => {
    const used = [...css.matchAll(/\.hero\.told ([^{]+)\{[^}]*?animation: ([\w-]+)/g)].map((m) => [m[1]!.trim(), m[2]!]);
    for (const part of ['h1 > span:first-child', '.word-step', '.hero-line > *', '.promise', '.search input', '.search .go', '.locate .icon', '.recent li', '.hero-down']) {
      expect(used.map((u) => u[0]), part).toContain(part);
    }
    const names = used.filter(([part]) => !/span$|h2$|::before/.test(part!)).map((u) => u[1]);
    expect(new Set(names).size).toBe(names.length);
    for (const [, name] of used) expect(css, name).toContain(`@keyframes ${name} {`);
  });

  test('the label at the line and its source are blocks: a move does not show on inline text', () => {
    expect(css).toMatch(/\.hero-line > \* \{ display: block; \}/);
  });

  test('the last thing has come before hero.ts ends the opening', () => {
    const told = Number(/TOLD_MS = (\d+)/.exec(readRepo('src/app/ui/hero.ts'))?.[1]);
    const ends = ['freeze', 'gauge', 'rise', 'open', 'press', 'aim', 'drop'].map((n) => ms(`at-${n}`) + ms(`dur-${n}`));
    ends.push(ms('at-step') + 4 * ms('gap-step') + ms('dur-step'), ms('at-source') + ms('dur-gauge'), ms('at-float') + 3 * ms('gap-float') + ms('dur-float'));
    for (const end of ends) expect(end).toBeLessThanOrEqual(told);
  });

  test('a page that loads starts at its top, and the way back from a lake keeps its place', () => {
    const app = readRepo('src/app/ui/app.ts');
    expect(app.indexOf("scrollRestoration = 'manual'")).toBeGreaterThan(0);
    expect(app.indexOf("scrollRestoration = 'manual'")).toBeLessThan(app.indexOf('fromLocation();\n  loaded'));
    expect(app).not.toContain("scrollRestoration = 'auto'");
    // Only a way back takes the place that was kept.
    expect(app).toContain('if (loaded) {');
  });

  test('the loading screen covers the home screen each time it is built, before anything of it is in the page', () => {
    const app = readRepo('src/app/ui/app.ts');
    const at = ["route.kind === 'home') {", 'cover();', 'renderHome(screen', 'uncover(!screen'].map((x) => app.indexOf(x));
    expect(at.every((x) => x > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
});
