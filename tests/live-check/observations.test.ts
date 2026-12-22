import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { Downloader } from '../../scripts/backtest/sources/http';
import {
  PULL_FROM,
  borrowArea,
  fetchLiveSyke,
  freezeEventsUrl,
  freezeRowUrl,
  handObservations,
  sykeUnscored,
  mergeObservations,
  sykeObservations,
  thicknessRowUrl,
  type HandFile,
  type LiveSykeRaw,
  type ObservationFile,
} from '../../scripts/live-check/observations';

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/syke-2026-12-22.json', import.meta.url), 'utf-8'),
) as LiveSykeRaw & { retrieved: string };
const DATA = new URL('../../scripts/live-check/data/', import.meta.url);
const handFile = JSON.parse(readFileSync(new URL('observed-2026-27.json', DATA), 'utf-8')) as HandFile;
const opts = { retrieved: '2026-12-22' };

const decoded = (u: string) => decodeURIComponent(u);

/** Serves the fixture as OData pages, by table, and counts requests. Thickness comes in two pages. */
function fakeSyke(): Downloader & { urls: string[] } {
  const urls: string[] = [];
  const page = (value: unknown[], next?: string) => ({ value, ...(next ? { 'odata.nextLink': next } : {}) });
  const ids = (u: string) => [...decoded(u).matchAll(/Paikka_Id eq (\d+)/g)].map((m) => Number(m[1]));
  const nros = (u: string) => [...decoded(u).matchAll(/Nro eq '([^']+)'/g)].map((m) => m[1]);
  return {
    urls,
    fetched: 0,
    fromDisk: 0,
    async text() {
      throw new Error('not used');
    },
    async json<T>(url: string): Promise<T> {
      urls.push(url);
      if (url === 'page-2') return page(fixture.thickness.slice(2)) as T;
      if (url.includes('/Jaanpaksuus?')) return page(fixture.thickness.slice(0, 2), 'page-2') as T;
      if (url.includes('/JaatJaanlahto?')) return page(fixture.freezeUp) as T;
      if (url.includes('/Paikka?')) return page(fixture.sites.filter((s) => ids(url).includes(s.Paikka_Id))) as T;
      if (url.includes('/Jarvi?')) return page(fixture.lakes.filter((l) => nros(url).includes(l.Nro))) as T;
      throw new Error(`unexpected ${url}`);
    },
  };
}

describe('SYKE URLs', () => {
  test('freeze-up events ask for both flags inside the dates', () => {
    const u = decoded(freezeEventsUrl('2026-09-01', '2026-12-23'));
    expect(u).toContain('(Lippu_id eq 29 or Lippu_id eq 30)');
    expect(u).toContain("Arvo ge datetime'2026-09-01T00:00:00'");
    expect(u).toContain("Arvo lt datetime'2026-12-23T00:00:00'");
  });

  test('row URLs name one site, one flag and one day', () => {
    expect(decoded(thicknessRowUrl(444, '2026-12-20'))).toMatch(
      /Jaanpaksuus\?\$filter=Paikka_Id eq 444 and Lippu_Id eq 41 and Aika eq datetime'2026-12-20T00:00:00'$/,
    );
    expect(decoded(freezeRowUrl(253, 30, '2026-12-15'))).toMatch(
      /JaatJaanlahto\?\$filter=Paikka_Id eq 253 and Lippu_id eq 30 and Arvo eq datetime'2026-12-15T00:00:00'$/,
    );
  });
});

describe('fetchLiveSyke', () => {
  test('follows the next page, asks for every site once, then their lakes', async () => {
    const dl = fakeSyke();
    const raw = await fetchLiveSyke(dl, PULL_FROM, '2026-12-22');
    expect(raw.thickness).toHaveLength(5);
    expect(raw.freezeUp).toHaveLength(5);
    expect(raw.sites.map((s) => s.Paikka_Id).sort((a, b) => a - b)).toEqual([253, 444, 2587, 3292]);
    expect(raw.lakes).toHaveLength(4);
    // The pull runs to the end of the retrieval day.
    expect(decoded(dl.urls[0])).toContain("Aika lt datetime'2026-12-23T00:00:00'");
    expect(dl.urls.filter((u) => u.includes('/Paikka?'))).toHaveLength(1);
  });
});

describe('sykeObservations', () => {
  const built = sykeObservations(fixture, opts);
  const obs = built.observations;

  test('every thickness reading becomes a row, 0 cm included and labelled', () => {
    const th = obs.filter((o) => o.kind === 'thickness');
    expect(th.map((o) => [o.lake.id, o.date, o.iceCm])).toEqual([
      ['syke:444', '2026-12-20', 13],
      ['syke:2587', '2026-11-11', 0],
      ['syke:2587', '2026-11-30', 22],
      ['syke:2587', '2026-12-11', 28],
      ['syke:2587', '2026-12-20', 34],
    ]);
    expect(th[1].note).toMatch(/open water at the hole/);
  });

  test('freeze-up keeps both flags and every event, and marks the October one out of window', () => {
    const on = obs.filter((o) => o.kind === 'ice-on').map((o) => [o.lake.id, o.date, o.event, o.inWindow]);
    expect(on).toEqual([
      ['syke:253', '2026-12-15', 'whole-view-frozen', true],
      ['syke:253', '2026-12-15', 'permanently-frozen', true],
      ['syke:3292', '2026-10-15', 'whole-view-frozen', false],
      ['syke:3292', '2026-11-13', 'whole-view-frozen', true],
      ['syke:3292', '2026-11-13', 'permanently-frozen', true],
    ]);
  });

  test('each site gets its point and the lake register area', () => {
    const kallavesi = obs.find((o) => o.lake.id === 'syke:253')!.lake;
    expect(kallavesi.name).toBe('Kallavesi (N60 81.70)');
    expect(kallavesi.center.lat).toBeCloseTo(62.89889, 4); // 625356 read as 62°53'56"
    expect(kallavesi.areaKm2).toBeCloseTo(316.06, 2);
    expect(kallavesi.depthClass).toBe('large');
    expect(kallavesi.region).toBe('Finland');
    expect(obs.find((o) => o.lake.id === 'syke:444')!.lake.areaKm2).toBeCloseTo(29.5, 1);
  });

  test('every row has a source URL for that row and the retrieval date', () => {
    for (const o of obs) {
      expect(o.sourceUrl).toMatch(/^https:\/\/rajapinnat\.ymparisto\.fi\/api\/Hydrologiarajapinta\/1\.1\/odata\//);
      expect(decoded(o.sourceUrl)).toContain(`Paikka_Id eq ${o.lake.id.slice(5)} `);
      expect(o.retrieved).toBe('2026-12-22');
    }
    expect(new Set(obs.map((o) => o.id)).size).toBe(obs.length);
  });

  test('a site with no coordinates anywhere is skipped with a reason, not dropped', () => {
    // Synthetic site 999999: not SYKE data, only here to exercise the skip path.
    const raw: LiveSykeRaw = {
      ...fixture,
      thickness: [...fixture.thickness, { Paikka_Id: 999999, Aika: '2026-12-01T00:00:00', Arvo: 5, Lippu_Id: 41 }],
      sites: [...fixture.sites, { Paikka_Id: 999999, Nimi: 'x', KoordLat: null, KoordLong: null, Jarvi_Id: null, JarviNro: null, JarviNimi: null }],
    };
    const r = sykeObservations(raw, opts);
    expect(r.observations).toHaveLength(obs.length);
    expect(r.skipped).toEqual([{ row: 'thickness site 999999 2026-12-01T00:00:00', reason: expect.stringMatching(/no usable coordinates/) }]);
  });
});

describe('sykeUnscored', () => {
  const lake = (name: string, note = 'area 3.00 km² from the SYKE lake register') => ({
    id: 'syke:1',
    name,
    center: { lat: 66, lon: 24 },
    depthClass: 'small' as const,
    areaKm2: 3,
    note,
  });

  test('river sites and sites without a register area are listed, not scored', () => {
    expect(sykeUnscored(lake('Tornionjoki, Pello'))).toBe('river site, not a lake');
    expect(sykeUnscored(lake('Kemijoki'))).toBe('river site, not a lake');
    expect(sykeUnscored(lake('Jokijärvi'))).toBeNull();
    expect(sykeUnscored(lake('Pesiöjärvi', 'site coordinates; area unknown, guessed 2 km²'))).toMatch(/area unknown/);
    expect(sykeUnscored(lake('Pääjärvi'))).toBeNull();
  });
});

describe('borrowArea', () => {
  const ref = (id: number, name: string, areaKm2: number, note: string) => ({
    id: `syke:${id}`,
    name,
    center: { lat: 67.82, lon: 27.74 },
    depthClass: (areaKm2 > 5 ? 'large' : 'small') as 'large' | 'small',
    areaKm2,
    note,
  });

  test('a site with no register area takes the area of the paired site on the same water', () => {
    const refs = new Map([
      [4033, ref(4033, 'Lokka, ylä', 2, 'site coordinates (DDMMSS); area unknown, guessed 2 km²')],
      [3721, ref(3721, 'Lokan tekojärvi', 315.401, 'site coordinates (DDMMSS); area 315.40 km² from the SYKE lake register')],
    ]);
    borrowArea(refs);
    const lokka = refs.get(4033)!;
    expect(lokka.areaKm2).toBe(315.401);
    expect(lokka.depthClass).toBe('large');
    expect(lokka.center).toEqual({ lat: 67.82, lon: 27.74 });
    expect(lokka.note).toBe('site coordinates (DDMMSS); area 315.40 km² from the SYKE lake register entry of site 3721 (Lokan tekojärvi), on the same water');
    expect(sykeUnscored(lokka)).toBeNull();
  });

  test('nothing changes when the paired site is missing or has no area either', () => {
    const lone = new Map([[4033, ref(4033, 'Lokka, ylä', 2, 'x; area unknown, guessed 2 km²')]]);
    borrowArea(lone);
    expect(lone.get(4033)!.areaKm2).toBe(2);
    const both = new Map([
      [4033, ref(4033, 'Lokka, ylä', 2, 'x; area unknown, guessed 2 km²')],
      [3721, ref(3721, 'Lokan tekojärvi', 2, 'x; area unknown, guessed 2 km²')],
    ]);
    borrowArea(both);
    expect(sykeUnscored(both.get(4033)!)).toMatch(/area unknown/);
  });

  test('the 22 Dec pull scores Lokka, ylä with the Lokka reservoir area and keeps Pesiöjärvi unscored', () => {
    const file = JSON.parse(readFileSync(new URL('observations-2026-12-22.json', DATA), 'utf-8')) as ObservationFile;
    const lokka = file.observations.filter((o) => o.lake.id === 'syke:4033');
    expect(lokka.length).toBe(2);
    for (const o of lokka) {
      expect(o.unscored).toBeUndefined();
      expect(o.lake.areaKm2).toBeCloseTo(315.401, 3);
    }
    expect(file.observations.filter((o) => o.lake.id === 'syke:4031').every((o) => o.unscored)).toBe(true);
  });
});

describe('hand-entered file', () => {
  const hand = handObservations(handFile, opts);

  test('holds the three Madison lakes with State Climatology Office URLs', () => {
    const madison = hand.filter((o) => o.lake.id.startsWith('wisc:'));
    expect(madison.map((o) => [o.lake.id, o.kind, o.date])).toEqual([
      ['wisc:wingra', 'ice-on', '2026-12-16'],
      ['wisc:mendota', 'open', '2026-12-17'],
      ['wisc:monona', 'open', '2026-12-17'],
    ]);
    for (const o of madison) {
      expect(o.sourceUrl).toMatch(/^https:\/\/climatology\.nelson\.wisc\.edu\//);
      expect(o.retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(o.inWindow).toBe(true);
      expect(o.lake.region).toBe('Wisconsin');
    }
  });

  test('a bad row stops the load and every problem is listed', () => {
    const bad: HandFile = {
      observations: [
        { lakeId: 'nowhere', kind: 'open', date: '2026-12-01', sourceName: 'A', sourceUrl: 'https://a.example/', retrieved: '2026-12-22' },
        { lakeId: 'wisc:mendota', kind: 'thickness', date: '2026-12-30', sourceName: '', sourceUrl: 'not a url', retrieved: '2026-12-22' },
      ],
    };
    expect(() => handObservations(bad, opts)).toThrowError(
      /hand row 1: unknown lakeId "nowhere"\nhand row 2: date is after the day it was retrieved; sourceUrl must be an http\(s\) URL; sourceName is empty; thickness rows need iceCm >= 0/,
    );
  });

  test('a lake written out in full is accepted', () => {
    const rows = handObservations(
      {
        observations: [
          {
            lake: { id: 'test:pond', name: 'Test pond', center: { lat: 60, lon: 20 }, depthClass: 'pond', areaKm2: 0.05, region: 'Test' },
            kind: 'thickness',
            iceCm: 7,
            date: '2026-12-10',
            sourceName: 'Test',
            sourceUrl: 'https://a.example/',
            retrieved: '2026-12-22',
          },
        ],
      },
      opts,
    );
    expect(rows[0]).toMatchObject({ id: 'test:pond:thickness:2026-12-10', iceCm: 7, inWindow: true });
  });
});

describe('mergeObservations', () => {
  const syke = sykeObservations(fixture, opts).observations;
  const hand = handObservations(handFile, opts);

  test('counts lakes, SYKE sites and kinds', () => {
    const madison = hand.filter((o) => o.lake.id.startsWith('wisc:'));
    const f = mergeObservations(syke, madison, opts);
    expect(f.counts).toEqual({
      rows: 13,
      inWindow: 12,
      scorable: 12,
      lakes: 7,
      sykeSites: 4,
      thickness: 5,
      iceOn: 6,
      open: 2,
      byRegion: { Finland: 10, Wisconsin: 3 },
    });
    expect(f.window).toEqual({ from: '2026-11-01', to: '2026-12-22' });
    expect(f.sources.map((s) => s.name)).toEqual([
      'SYKE (Finnish Environment Institute), Hydrology API',
      'Wisconsin State Climatology Office',
    ]);
    const all = mergeObservations(syke, hand, opts);
    // 11 city rows (now unscored) and 29 rows from the association's tables.
    expect(all.counts.byRegion).toEqual({ Finland: 10, Minnesota: 1, 'Northwest Territories': 40, Wisconsin: 3 });
    expect(all.sources.map((s) => s.name)).toContain('City of Yellowknife, ice safety information (ice testing with the Great Slave Snowmobile Association)');
  });

  test('two rows with the same id are an error', () => {
    expect(() => mergeObservations(syke, [syke[0]], opts)).toThrowError(/share the id syke:444:thickness:2026-12-20/);
  });
});

describe('saved pulls', () => {
  const pulls = readdirSync(DATA).filter((f) => /^observations-\d{4}-\d{2}-\d{2}\.json$/.test(f));

  test('there is at least one', () => {
    expect(pulls.length).toBeGreaterThan(0);
  });

  test.each(pulls)('%s covers at least 20 SYKE sites and every row is sourced', (name) => {
    const f = JSON.parse(readFileSync(new URL(name, DATA), 'utf-8')) as ObservationFile;
    expect(f.counts.sykeSites).toBeGreaterThanOrEqual(20);
    const scorableSites = new Set(
      f.observations.filter((o) => o.lake.id.startsWith('syke:') && o.inWindow && !o.unscored).map((o) => o.lake.id),
    );
    expect(scorableSites.size).toBeGreaterThanOrEqual(20);
    expect(f.counts.rows).toBe(f.observations.length);
    for (const o of f.observations) {
      expect(o.sourceUrl).toMatch(/^https:\/\//);
      expect(o.retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(o.retrieved <= f.retrieved).toBe(true);
    }
    for (const id of ['wisc:wingra', 'wisc:mendota', 'wisc:monona']) expect(f.observations.some((o) => o.lake.id === id)).toBe(true);
  });
});
