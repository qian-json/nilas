import { describe, expect, test } from 'vitest';
import { readRepo } from './css';
import { CREDIT_ORDER, creditRuns, creditsBlock, type Credits } from '../../src/app/ui/credits';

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

  test('without credits nothing is drawn', () => {
    expect(creditsBlock(null)).toBeNull();
    expect(creditsBlock(undefined)).toBeNull();
  });

  test('app.ts passes one credits value to both screens', () => {
    const app = readRepo('src/app/ui/app.ts');
    expect(app).toMatch(/const CREDITS: Credits \| null = /);
    expect(app.match(/credits: CREDITS,/g)).toHaveLength(2);
  });

});
