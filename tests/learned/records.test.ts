import { describe, expect, it } from 'vitest';
import { pickSmhi, SMHI_MIN_READINGS, smhiPartStations } from '../../scripts/learn/records';
import type { SmhiLake, SmhiStation } from '../../scripts/backtest/sources/smhi';
import type { LakeRef, RecordSet, ThicknessRecord } from '../../scripts/backtest/types';

const lake = (id: string): LakeRef => ({ id, name: id, center: { lat: 60, lon: 15 }, depthClass: 'large', areaKm2: 20 });

/** `n` readings of `cm` in the winter that starts in `year`, from 10 January on. */
function winter(l: LakeRef, year: number, n: number, cm = 30): ThicknessRecord[] {
  return Array.from({ length: n }, (_, i) => ({
    lake: l,
    date: `${year + 1}-01-${String(10 + i * 7).padStart(2, '0')}`,
    iceCm: cm,
    source: 'SMHI',
  }));
}

function set(): RecordSet {
  const a = lake('smhi:1');
  const b = lake('smhi:2');
  const thickness = [
    ...[1990, 1991, 1992, 1993, 1994, 1995].flatMap((y) => winter(a, y, 3)),
    ...winter(a, 1996, 2), // too few readings
    ...winter(a, 1997, 4, 0), // only 0 cm readings
    ...[2000, 2001].flatMap((y) => winter(b, y, 3)),
  ];
  const iceOn = [
    { lake: a, iceOn: '1990-12-01', source: 'SMHI freeze-up' },
    { lake: a, iceOn: '1996-12-01', source: 'SMHI freeze-up' },
    { lake: lake('smhi:9'), iceOn: '1990-12-01', source: 'SMHI freeze-up' },
  ];
  return { thickness, iceOn, skipped: [] };
}

const seasonsOf = (r: RecordSet, id: string) =>
  [...new Set(r.thickness.filter((t) => t.lake.id === id).map((t) => Number(t.date.slice(0, 4)) - 1))].sort();

describe('pickSmhi', () => {
  it('keeps at most perLake eligible seasons per lake, every reading of each', () => {
    expect(SMHI_MIN_READINGS).toBe(3);
    const r = pickSmhi(set(), 4);
    const a = seasonsOf(r, 'smhi:1');
    expect(a.length).toBe(4);
    for (const y of a) expect([1990, 1991, 1992, 1993, 1994, 1995]).toContain(y);
    expect(r.thickness.filter((t) => t.lake.id === 'smhi:1').length).toBe(12);
    // A lake with fewer eligible seasons keeps them all.
    expect(seasonsOf(r, 'smhi:2')).toEqual([2000, 2001]);
  });

  it('is deterministic and depends on the seed only', () => {
    expect(seasonsOf(pickSmhi(set(), 4), 'smhi:1')).toEqual(seasonsOf(pickSmhi(set(), 4), 'smhi:1'));
    const seeds = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((s) => seasonsOf(pickSmhi(set(), 2, s), 'smhi:1').join()));
    expect(seeds.size).toBeGreaterThan(1);
  });

  it('keeps freeze-up dates only for kept lakes and seasons', () => {
    const r = pickSmhi(set(), 6);
    expect(r.iceOn.map((o) => `${o.lake.id} ${o.iceOn}`)).toEqual(['smhi:1 1990-12-01']);
  });
});

describe('smhiPartStations', () => {
  const station = (id: number, name: string, catchment = '--'): SmhiStation =>
    ({ id, name, catchment, lat: 59, lon: 13, from: '1980-01-01', to: '2010-01-01', active: false, network: 'CORE' });
  const lakeOf = (name: string, areaKm2: number): SmhiLake => ({ qid: 'Q1', name, areaKm2, gapKm: 1, part: null });

  it('finds stations on a named part of a lake and keeps stations on the lake itself', () => {
    const thicknessStations = [
      station(70770, 'VÄNERN Vänersborgsviken'),
      station(70771, 'MÄLAREN Norra Björkfjärden'),
      station(70774, 'Siljan'),
      station(70024, 'ALLGUNNEN LAGAN', 'LAGAN'),
      station(70500, 'GAUTSTRÄSK, ÖVRE'),
      station(70098, 'BÅVEN DELEN VID SPARREHOLM'),
      station(70600, 'STORSJÖN VID GÄLLÖ'),
    ];
    const lakes = new Map<number, SmhiLake | null>([
      [70770, lakeOf('Vänern', 5650)],
      [70771, lakeOf('Mälaren', 1072)],
      [70774, lakeOf('Siljan', 292)],
      [70024, lakeOf('Allgunnen', 13)],
      [70500, lakeOf('Övre Gautsträsk', 9)],
      [70098, lakeOf('Båven', 64)],
      [70600, lakeOf('Storsjön', 12)],
    ]);
    expect([...smhiPartStations({ thicknessStations, freezeUpStations: [station(70770, 'VÄNERN Vänersborgsviken')], lakes })].sort()).toEqual([
      70098, 70770, 70771,
    ]);
  });
});
