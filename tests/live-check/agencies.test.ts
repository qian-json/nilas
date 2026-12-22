import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { depthClassFor } from '../../src/core/lake/depth';
import {
  APRFC_LAKES,
  SMHI_LAKES,
  alaskaDay,
  aprfcObservations,
  aprfcYearUrl,
  nominatimSearchUrl,
  osmLakeFromReply,
  osmLakeFromSearch,
  parseAprfc,
  parseSmhiStations,
  smhiFreezeCsvUrl,
  smhiFreezeDates,
  smhiObservations,
  smhiStationsSince,
} from '../../scripts/live-check/agencies';
import { planRows } from '../../scripts/live-check/check';
import { handObservations, type HandFile, type ObservationFile } from '../../scripts/live-check/observations';
import type { NominatimReverse } from '../../src/core/lake/nominatim';

const FIX = new URL('./fixtures/', import.meta.url);
const DATA = new URL('../../scripts/live-check/data/', import.meta.url);
const smhiCsv = readFileSync(new URL('smhi-70588.csv', FIX), 'utf-8');
const aprfcJson = JSON.parse(readFileSync(new URL('aprfc-2026-excerpt.json', FIX), 'utf-8')) as unknown;
const handFile = JSON.parse(readFileSync(new URL('observed-2026-27.json', DATA), 'utf-8')) as HandFile;
const pulled = JSON.parse(readFileSync(new URL('observations-2026-12-22.json', DATA), 'utf-8')) as ObservationFile;

const saittajarvi = { id: 70588, name: 'SAITTAJÄRVI', lat: 67.3548, lon: 22.2842, to: '2026-11-09', active: true };
const opts = { retrieved: '2026-12-22', windowFrom: '2026-11-01' };

describe('SMHI freeze-up dates', () => {
  test('reads every date of one season from a real station file, and nothing from other seasons', () => {
    expect(smhiFreezeDates(smhiCsv, '2026-2027')).toEqual([
      { date: '2026-10-12', quality: 'O' },
      { date: '2026-11-10', quality: 'O' },
    ]);
    expect(smhiFreezeDates(smhiCsv, '2025-2026').map((d) => d.date)).toEqual(['2025-10-21', '2025-11-06']);
    expect(smhiFreezeDates('no table here', '2026-2027')).toEqual([]);
  });

  test('station list: keeps active stations with a last observation in the window', () => {
    const list = parseSmhiStations({
      station: [
        { id: 70588, name: 'SAITTAJÄRVI', latitude: 67.3548, longitude: 22.2842, active: true, to: Date.parse('2026-11-09T22:00:00Z') },
        { id: 70771, name: 'MÄLAREN', latitude: 59.4422, longitude: 17.4418, active: true, to: Date.parse('2023-03-09T22:00:00Z') },
        { id: 1, name: 'BORDER', latitude: 0, longitude: 0, active: true, to: Date.parse('2026-12-01T00:00:00Z') },
        { id: 70558, name: 'SADDAJAURE', latitude: 66.41, longitude: 18.33, active: false, to: Date.parse('2026-12-01T00:00:00Z') },
      ],
    });
    expect(list.map((s) => s.id)).toEqual([70588, 70771, 70558]);
    expect(smhiStationsSince(list, '2026-11-01').map((s) => s.id)).toEqual([70588]);
  });

  test('one ice-on row per date, the October freeze-up kept but outside the window, and the later one reported by the scorer', () => {
    const built = smhiObservations([saittajarvi], new Map([[70588, smhiCsv]]), opts);
    expect(built.skipped).toEqual([]);
    const [oct, nov] = built.observations;
    expect(built.observations).toHaveLength(2);
    expect(oct).toMatchObject({ id: 'smhi:70588:ice-on:2026-10-12', kind: 'ice-on', event: 'freeze-up', inWindow: false });
    expect(nov).toMatchObject({ id: 'smhi:70588:ice-on:2026-11-10', inWindow: true, sourceUrl: smhiFreezeCsvUrl(70588), retrieved: '2026-12-22' });
    expect(nov.unscored).toBeUndefined();
    expect(nov.lake).toMatchObject({ id: 'smhi:70588', name: 'Saittajärvi', region: 'Sweden', areaKm2: 3.519, depthClass: 'small' });
    expect(nov.lake.note).toContain('Wikidata Q10660250');

    const file: ObservationFile = { ...pulled, observations: built.observations };
    const plan = planRows(file, '2026-12-22');
    expect(plan.get(oct.id)?.status).toBe('unscored');
    expect(plan.get(nov.id)).toMatchObject({ status: 'reported' });
  });

  test('a station with no matched lake is listed and not scored; a station with no row this season is skipped with a reason', () => {
    const built = smhiObservations([saittajarvi, { ...saittajarvi, id: 70001, name: 'OTHER' }], new Map([[70588, smhiCsv], [70001, smhiCsv.replace(/2026-2027/g, '2020-2021')]]), {
      ...opts,
      lakes: new Map(),
    });
    expect(built.observations.every((o) => o.unscored?.includes('size class would be a guess'))).toBe(true);
    expect(built.skipped).toEqual([{ row: 'SMHI station 70001 OTHER', reason: 'no freeze-up row for 2026-2027' }]);
  });

  test('every matched lake has a positive area and a Wikidata item', () => {
    for (const [id, l] of SMHI_LAKES) {
      expect(l.areaKm2, String(id)).toBeGreaterThan(0);
      expect(l.qid).toMatch(/^Q\d+$/);
    }
  });
});

describe('NWS Alaska-Pacific River Forecast Center ice thickness', () => {
  test('APRFC times are UTC and become Alaska days (UTC minus 9 hours)', () => {
    expect(alaskaDay('2026-12-02 02:00:00')).toBe('2026-12-01');
    expect(alaskaDay('2026-12-01 19:40:00')).toBe('2026-12-01');
    expect(alaskaDay('2026-11-03 00:40:00')).toBe('2026-11-02');
    expect(alaskaDay('not a time')).toBeNull();
  });

  test('reads a real excerpt: lake rows in cm from this season only, rivers skipped, unknown lakes not scored', () => {
    const sites = parseAprfc(aprfcJson);
    expect(sites).toHaveLength(12);
    const built = aprfcObservations(sites, { ...opts, from: '2026-09-01', sourceUrl: aprfcYearUrl(2026) });
    const byId = new Map(built.observations.map((o) => [o.id, o]));
    expect([...byId.keys()].sort()).toEqual([
      'aprfc:BRLA2:thickness:2026-11-02',
      'aprfc:BRLA2:thickness:2026-12-01',
      'aprfc:SMLA2:thickness:2026-11-02',
      'aprfc:SMLA2:thickness:2026-12-01',
      'aprfc:TWBA2:thickness:2026-11-02',
      'aprfc:TWBA2:thickness:2026-12-01',
    ]);
    expect(byId.get('aprfc:BRLA2:thickness:2026-12-01')).toMatchObject({ iceCm: 33.02, inWindow: true, sourceUrl: aprfcYearUrl(2026) });
    expect(byId.get('aprfc:SMLA2:thickness:2026-12-01')).toMatchObject({ iceCm: 38.1 });
    expect(byId.get('aprfc:SMLA2:thickness:2026-12-01')!.lake).toMatchObject({ name: 'Smith Lake', areaKm2: 0.105, region: 'Alaska' });
    expect(byId.get('aprfc:TWBA2:thickness:2026-12-01')!.unscored).toContain('no known area');
    expect(built.skipped.map((s) => s.reason)).toEqual(['river site, not a lake', 'river site, not a lake']);
  });

  test('every lake in the table has a positive area and an OpenStreetMap source', () => {
    for (const [lid, l] of APRFC_LAKES) {
      expect(l.areaKm2, lid).toBeGreaterThan(0);
      expect(l.source).toMatch(/^OpenStreetMap osm:(way|relation)\/\d+ \(https:\/\/www\.openstreetmap\.org\/(way|relation)\/\d+\)/);
    }
  });
});

describe('OpenStreetMap lake at a point, read as the app reads it', () => {
  const square = (lat: number, lon: number, d: number) => [
    [lon - d, lat - d],
    [lon + d, lat - d],
    [lon + d, lat + d],
    [lon - d, lat + d],
    [lon - d, lat - d],
  ];
  const reply = (over: Partial<NominatimReverse> = {}) =>
    ({
      osm_type: 'way',
      osm_id: 7,
      category: 'natural',
      type: 'water',
      name: 'Test Lake',
      geojson: { type: 'Polygon', coordinates: [square(62.45, -114.39, 0.01)] },
      ...over,
    }) as unknown as NominatimReverse;

  test('a point inside the outline gives the lake and its area; a point outside gives none', () => {
    const hit = osmLakeFromReply('t', { lat: 62.45, lon: -114.39 }, reply());
    expect(hit.lake).toMatchObject({ id: 'osm:way/7', name: 'Test Lake', bay: false });
    expect(hit.lake!.areaKm2).toBeGreaterThan(2);
    expect(hit.lake!.areaKm2).toBeLessThan(3);
    expect(osmLakeFromReply('t', { lat: 62.5, lon: -114.39 }, reply()).lake).toBeNull();
    expect(osmLakeFromReply('t', { lat: 62.45, lon: -114.39 }, reply({ category: 'waterway', type: 'stream' })).lake).toBeNull();
  });

  test('search: the first result that is still water, at its own point', () => {
    const stream = { ...reply({ category: 'waterway', type: 'stream' }), lat: '62.45', lon: '-114.39' };
    const lake = { ...reply(), lat: '62.45', lon: '-114.39' };
    const out = osmLakeFromSearch('t', 'Test Lake', [stream, lake]);
    expect(out.lake).toMatchObject({ id: 'osm:way/7' });
    expect(out.url).toBe(nominatimSearchUrl('Test Lake'));
    expect(osmLakeFromSearch('t', 'none', []).lake).toBeNull();
  });
});

describe('hand rows outside Finland and Wisconsin', () => {
  const rows = handObservations(handFile, { retrieved: '2026-12-22' }).filter((o) => !['Finland', 'Wisconsin'].includes(o.lake.region ?? ''));

  test('each has an agency URL, a retrieval date, a region and the size class its area gives', () => {
    expect(rows.length).toBeGreaterThanOrEqual(12);
    for (const o of rows) {
      expect(o.sourceUrl, o.id).toMatch(/^https:\/\/(www\.yellowknife\.ca|www\.dnr\.state\.mn\.us|cabinradio\.ca)\//);
      expect(o.retrieved).toBe('2026-12-22');
      expect(o.lake.region).toMatch(/^(Northwest Territories|Minnesota)$/);
      expect(o.lake.depthClass, o.id).toBe(depthClassFor(o.lake.areaKm2));
    }
  });

  test('Yellowknife rows hold the mean of the sites the city lists, converted from inches', () => {
    const frame = rows.find((o) => o.lake.id === 'yk:frame')!;
    expect(frame.iceCm).toBe(17.15); // (7 + 6.5) / 2 = 6.75 in
    expect(frame.note).toContain('Frame Lake (City Hall): 7 in');
    expect(frame.note).toContain('Frame Lake (Co-op): 6.5 in');
    const bay = rows.find((o) => o.lake.id === 'yk:yellowknife-bay')!;
    expect(bay.iceCm).toBe(19.37); // (6 + 8 + 8.5 + 8) / 4 = 7.625 in
  });
});

describe('the pulled file for 22 Dec 2026', () => {
  const outside = pulled.observations.filter((o) => !['Finland', 'Wisconsin'].includes(o.lake.region ?? ''));
  const plan = planRows(pulled, '2026-12-22');
  const scored = outside.filter((o) => plan.get(o.id)?.status === 'scored');

  test('at least 10 rows outside Finland and Wisconsin are scored, each with a URL and a retrieval date', () => {
    expect(scored.length).toBeGreaterThanOrEqual(10);
    for (const o of scored) {
      expect(o.sourceUrl).toMatch(/^https:\/\//);
      expect(o.retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const regions = new Set(scored.map((o) => o.lake.region));
    expect([...regions].sort()).toEqual(['Alaska', 'Minnesota', 'Northwest Territories', 'Sweden']);
  });

  test('counts by region match the rows', () => {
    const by: Record<string, number> = {};
    for (const o of pulled.observations) by[o.lake.region ?? 'unknown'] = (by[o.lake.region ?? 'unknown'] ?? 0) + 1;
    expect(pulled.counts.byRegion).toEqual(by);
  });
});
