import { describe, expect, test } from 'vitest';
import { readRepo } from './css';
import { CREDIT_ORDER, creditRuns, creditsLines, type Credits } from '../../src/app/ui/credits';
import { createMore } from '../../src/app/ui/more';
import { CREDIT_LINE, WORDS } from '../../src/app/ui/words';
import { fake, installFakeDom } from './fakeDom';

// The shape of WORDS.credits on the copy track (words.ts), with made-up text.
const FIXTURE = {
  heading: 'Data sources and licenses',
  osm: ['Outlines are ', { text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' }, '.'],
  weather: ['Weather by ', { text: 'Open-Meteo.com', href: 'https://open-meteo.com/' }, '.'],
  search: ['Search by ', { text: 'Nominatim', href: 'https://nominatim.org/' }, ''],
  map: [{ text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' }],
} as const;

describe('credits', () => {
  test('the words track shape fits Credits as it is, with its extra map line', () => {
    const c: Credits = FIXTURE;
    expect(CREDIT_ORDER.map((k) => c[k].length)).toEqual([3, 3, 3]);
  });

  test('a line becomes runs in order; links keep their address; empty text is dropped', () => {
    expect(creditRuns(FIXTURE.osm)).toEqual([
      { text: 'Outlines are ', href: null },
      { text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' },
      { text: '.', href: null },
    ]);
    expect(creditRuns(FIXTURE.search)).toHaveLength(2);
  });

  test('without the full credits only the short credit is drawn', () => {
    const { uninstall } = installFakeDom();
    try {
      // The rows that open are gone; the short credit stays.
      const kids = fake(createMore(null).el).children;
      expect(kids.filter((k) => k.className === 'row-more' && !k.hidden)).toHaveLength(0);
      expect(kids.at(-1)!.className).toBe('credit-line');
    } finally {
      uninstall();
    }
  });

  test('the short credit names and links both required sources, and shows without opening a row', () => {
    const text = creditRuns(CREDIT_LINE).map((r) => r.text).join('');
    expect(text).toContain('Open-Meteo.com');
    expect(text).toContain('© OpenStreetMap contributors');
    expect(creditRuns(CREDIT_LINE).flatMap((r) => (r.href ? [r.href] : []))).toEqual([
      'https://open-meteo.com/', 'https://www.openstreetmap.org/copyright',
    ]);
  });

  test('every full credit line is drawn, last on the screen, with links that open in a new tab', () => {
    const { uninstall } = installFakeDom();
    try {
      expect(creditsLines(WORDS.credits)).toHaveLength(CREDIT_ORDER.length);
      const more = fake(createMore(WORDS.credits, () => {}).el);
      for (const k of CREDIT_ORDER) expect(more.textContent).toContain(creditRuns(WORDS.credits[k]).map((r) => r.text).join(''));
      for (const a of more.find((e) => e.tagName === 'A')) {
        expect(a.getAttribute('target')).toBe('_blank');
        expect(a.getAttribute('rel')).toBe('noopener');
      }
    } finally {
      uninstall();
    }
    expect(readRepo('src/app/ui/lakeView.ts')).toMatch(/map\.el, more\.el\)/);
  });

  test('app.ts passes one credits value to both screens', () => {
    const app = readRepo('src/app/ui/app.ts');
    expect(app).toMatch(/const CREDITS: Credits \| null = /);
    expect(app.match(/credits: CREDITS,/g)).toHaveLength(2);
  });

});
