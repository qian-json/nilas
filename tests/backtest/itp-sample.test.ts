// The ECCC Ice Thickness Program in the backtest sample: which stations and seasons, the
// snow depth carried on each record, and how its lakes are split. The CSV excerpt holds real
// ECCC rows; the KML files are ECCC's own, unchanged.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { depthClassFor } from '../../src/core/lake/depth';
import { ECCC_ITP_LAKES, parseKml, stationPoint, type ItpKml } from '../../scripts/backtest/sources/eccc-itp';
import {
  capSeasons,
  chooseItpSeed,
  ITP_GROUPS,
  ITP_SEASONS_PER_LAKE,
  itpGroupOf,
  itpMinReadings,
  itpSample,
  itpStratum,
} from '../../scripts/backtest/sources/sample';
import { seasonOf } from '../../scripts/backtest/sources/syke';
import {
  hashUnit,
  HELD_OUT_SHARE,
  isBalanced,
  seedFor,
  sideOf,
  SOURCE_SEEDS,
  sourceOfLake,
  splitKey,
  SPLIT_GROUPS,
  SPLIT_SEED,
  weatherCellConflicts,
  weatherCellGroups,
} from '../../scripts/backtest/split';
import type { LakeRef, RecordSet, ThicknessRecord } from '../../scripts/backtest/types';

const fx = (name: string) => readFileSync(new URL(`./fixtures/eccc-itp/${name}`, import.meta.url), 'utf8');
const raw = () => ({
  csv: fx('lakes-excerpt.csv'),
  kml: { '1947-2002': fx('Originalicethickness.kml'), '2002': fx('Icethickness.kml') } as Record<ItpKml, string>,
});

/** The stations the sample keeps, as lakes, with their ECCC points. */
function keptStations(): LakeRef[] {
  const places = { '1947-2002': parseKml(fx('Originalicethickness.kml')), '2002': parseKml(fx('Icethickness.kml')) };
  return Object.entries(ECCC_ITP_LAKES)
    .filter(([, l]) => ITP_GROUPS.includes(l.group))
    .map(([id, l]) => {
      const at = stationPoint(l, places);
      if (!at) throw new Error(`no point for ${id}`);
      return { id: `eccc-itp:${id}`, name: l.lake, center: { lat: at.lat, lon: at.lon }, depthClass: depthClassFor(l.areaKm2), areaKm2: l.areaKm2 };
    });
}

describe('season cap with a reading minimum', () => {
  // Made-up lake: three seasons with 1, 3 and 4 readings above 0 cm, one 0 cm reading.
  const lake: LakeRef = { id: 't:a', name: null, center: { lat: 50, lon: -90 }, depthClass: 'large', areaKm2: 50 };
  const rec = (date: string, iceCm = 30): ThicknessRecord => ({ lake, date, iceCm, source: 't' });
  const records: RecordSet = {
    thickness: [
      rec('1990-02-01'),
      rec('1991-01-01'), rec('1991-01-08'), rec('1991-01-15'), rec('1991-01-22', 0),
      rec('1992-01-01'), rec('1992-01-08'), rec('1992-01-15'), rec('1992-01-22'),
    ],
    iceOn: [],
    skipped: [],
  };
  const seasons = (r: RecordSet) => [...new Set(r.thickness.map((t) => seasonOf(t.date)))].sort();

  test('no minimum keeps the old rule: any season with a record can be picked', () => {
    expect(capSeasons(records, 3, new Set())).toEqual(capSeasons(records, 3, new Set(), undefined, () => 0));
    expect(seasons(capSeasons(records, 3, new Set()))).toEqual(['1989-90', '1990-91', '1991-92']);
  });

  test('a minimum of 3 leaves out the season with 1 reading; 0 cm readings do not count toward it', () => {
    expect(seasons(capSeasons(records, 3, new Set(), undefined, () => 3))).toEqual(['1990-91', '1991-92']);
    expect(seasons(capSeasons(records, 3, new Set(), undefined, () => 4))).toEqual(['1991-92']);
  });

  test('a kept season keeps all its readings, the 0 cm one included', () => {
    const kept = capSeasons(records, 3, new Set(), undefined, () => 3);
    expect(kept.thickness.filter((t) => seasonOf(t.date) === '1990-91')).toHaveLength(4);
  });
});

describe('ECCC Ice Thickness Program sample', () => {
  test('weekly stations need 3 readings a season, Ontario survey lakes 1', () => {
    expect(itpMinReadings('eccc-itp:YGM')).toBe(3);
    expect(itpMinReadings('eccc-itp:T07')).toBe(1);
    expect(itpGroupOf('eccc-itp:YQT')).toBe('great-lakes');
    expect(itpGroupOf('syke:458')).toBeNull();
    expect(itpGroupOf('eccc-itp:great-slave-lake')).toBe('inland');
    expect(itpGroupOf('eccc-itp:lake-huron')).toBe('great-lakes');
  });

  test('Great Lakes shore stations are left out; inland and survey stations stay, with their snow depth', () => {
    const s = itpSample(raw());
    const ids = new Set(s.thickness.map((t) => t.lake.id));
    expect(ids.has('eccc-itp:YQT')).toBe(false);
    // YZF sits on Great Slave Lake, whose stations share one lake id (research b651791).
    expect([...ids].sort()).toEqual(['eccc-itp:YGM', 'eccc-itp:great-slave-lake']);
    const first = s.thickness.find((t) => t.lake.id === 'eccc-itp:YGM' && t.date === '1984-12-14')!;
    expect(first.iceCm).toBe(42);
    expect(first.snowCm).toBe(1);
    expect(first.source).toBe('ECCC Ice Thickness Program');
    // The excerpt's T07 readings (February 1977 to 1979) are in seasons before the loader's window, which starts with 1979-80.
    expect(s.thickness.filter((t) => t.lake.id === 'eccc-itp:T07')).toEqual([]);
  });

  test('at most ITP_SEASONS_PER_LAKE seasons per station', () => {
    expect(ITP_SEASONS_PER_LAKE).toBe(4);
    const s = itpSample(raw(), 1);
    for (const id of new Set(s.thickness.map((t) => t.lake.id))) {
      expect(new Set(s.thickness.filter((t) => t.lake.id === id).map((t) => seasonOf(t.date))).size).toBe(1);
    }
  });
});

describe('split of the ECCC Ice Thickness Program lakes', () => {
  const stations = keptStations();

  test('35 stations: 15 inland, 20 Ontario survey', () => {
    expect(stations).toHaveLength(35);
    expect(stations.filter((l) => itpGroupOf(l.id) === 'inland')).toHaveLength(15);
  });

  test('SPLIT_GROUPS joins every pair of stations in one weather cell, and only those plus Great Slave Lake', () => {
    expect(weatherCellConflicts(stations)).toEqual([]);
    const cells = weatherCellGroups(stations);
    const table = new Map<string, string[]>();
    for (const [id, g] of Object.entries(SPLIT_GROUPS)) if (id.startsWith('eccc-itp:')) table.set(g, [...(table.get(g) ?? []), id]);
    expect(table.get('great-slave')).toEqual(['eccc-itp:YFL', 'eccc-itp:YZF']);
    table.delete('great-slave');
    expect([...table.values()].map((ids) => [...ids].sort()).sort()).toEqual(cells.map((g) => [...g].sort()).sort());
  });

  test('every group in SPLIT_GROUPS holds lakes of one source, so they share a seed', () => {
    const groups = new Map<string, Set<string>>();
    for (const [id, g] of Object.entries(SPLIT_GROUPS)) groups.set(g, (groups.get(g) ?? new Set()).add(sourceOfLake(id)));
    for (const sources of groups.values()) expect(sources.size).toBe(1);
  });

  test('the source seed is the smallest balanced one on station group by size class', () => {
    expect(SOURCE_SEEDS['eccc-itp']).toBe(12);
    expect(chooseItpSeed(stations)).toBe(12);
    expect(isBalanced(stations, 12, itpStratum)).toBe(true);
    expect(seedFor('eccc-itp:WTL')).toBe(12);
  });

  test('under SPLIT_SEED only 1 of the 14 inland split units (Great Slave Lake) would be held out', () => {
    const inland = stations.filter((l) => itpGroupOf(l.id) === 'inland');
    const keys = new Set(inland.map((l) => splitKey(l.id)));
    expect(keys.size).toBe(14);
    const held = [...keys].filter((k) => hashUnit(k, SPLIT_SEED) < HELD_OUT_SHARE);
    expect(held).toEqual(['group:great-slave']);
  });

  test('lakes of the other sources keep the side SPLIT_SEED gives them', () => {
    for (const id of ['syke:458', 'syke:402', 'wisc:wingra', 'mndnr:27013300', 'eccc:lake-239', 'liag:RA1']) {
      expect(seedFor(id)).toBe(SPLIT_SEED);
      expect(sideOf(id)).toBe(sideOf(id, SPLIT_SEED));
    }
  });

  test('held out under seed 12: 4 inland stations and 13 survey lakes in 2 groups', () => {
    const held = stations.filter((l) => sideOf(l.id) === 'held-out').map((l) => l.id.slice('eccc-itp:'.length));
    expect(held.filter((id) => ECCC_ITP_LAKES[id].group === 'inland').sort()).toEqual(['WIQ', 'WTL', 'YBT', 'YEI']);
    expect(held.filter((id) => ECCC_ITP_LAKES[id].group === 'ontario-survey')).toHaveLength(13);
    expect(sideOf('eccc-itp:YFL')).toBe(sideOf('eccc-itp:YZF'));
  });
});
