import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { DEMO_LAKES } from '../../src/app/ui/demo';
import { VERDICT_WORDS, WORDS } from '../../src/app/ui/words';

function strings(o: unknown): string[] {
  if (typeof o === 'string') return [o];
  if (o && typeof o === 'object') return Object.values(o).flatMap(strings);
  return [];
}

test('only the three verdicts exist', () => {
  expect(Object.keys(VERDICT_WORDS).sort()).toEqual(['maybe-drill', 'not-yet', 'open-water']);
});

test('no shown word calls ice safe', () => {
  for (const s of [...strings(WORDS), ...strings(VERDICT_WORDS)]) expect(s.toLowerCase()).not.toMatch(/safe/);
});

test('no ui source file says safe in a string', () => {
  const dir = join(import.meta.dirname, '../../src/app/ui');
  for (const f of readdirSync(dir)) {
    const text = readFileSync(join(dir, f), 'utf8');
    for (const lit of text.match(/(['"`])(?:(?!\1).)*\1/g) ?? []) expect(lit.toLowerCase(), f).not.toMatch(/safe/);
  }
});

test('the estimate notice is there', () => {
  expect(WORDS.estimate).toBe('Estimate, not a measurement');
});

test('three demo lakes', () => {
  expect(DEMO_LAKES.map((d) => d.name)).toEqual(['Lake Mendota', 'Mille Lacs', 'Lake Champlain']);
});
