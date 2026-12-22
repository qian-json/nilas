// Which lakes and seasons go into the baseline. Every rule here looks only at the
// measurements' place, size and record length, never at how the model scores on them.
import { ecccRecords, type EcccOptions } from './eccc';
import { ECCC_ITP_LAKES, ecccItpRecords, seasonStart as itpSeasonStart, type EcccItpRaw, type ItpGroup } from './eccc-itp';
import { liagIceOn, liagLakes, liagRecords } from './liag';
import { ACRE_KM2, dnrRecords, type DnrIceIn, type DnrLakeInfo } from './mndnr';
import { seasonOf, sykeLakeRefs, sykeRecords, type SykeRaw } from './syke';
import { madisonRecords, type MadisonLake } from './wisc';
import { chooseSeed, hashUnit, lakesOf } from '../split';
import type { IceOnRecord, LakeRef, RecordSet, ThicknessRecord } from '../types';

export interface SampleWindow {
  firstSeason: number;
  lastSeason: number;
}

export const seasonStartYear = (date: string) => Number(seasonOf(date).slice(0, 4));
export const inWindow = (w: SampleWindow) => (date: string) => {
  const y = seasonStartYear(date);
  return y >= w.firstSeason && y <= w.lastSeason;
};

/** Picks `n` items spread evenly over a list sorted by `key`, always including both ends. */
export function spread<T>(items: T[], n: number, key: (t: T) => number): T[] {
  const sorted = [...items].sort((a, b) => key(a) - key(b));
  if (sorted.length <= n) return sorted;
  if (n <= 1) return sorted.slice(0, n);
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(sorted[Math.round((i * (sorted.length - 1)) / (n - 1))]);
  return out;
}

// ---------- seasons per lake ----------

/** Seed for capSeasons. Fixed once, from nothing but the lake ids and seasons. */
export const SEASON_SEED = 2026;

/**
 * Keeps every record of the lakes in `keepAll`; for any other lake, only its records in
 * `perLake` of its seasons: the seasons with the lowest seeded hash of lake id and season.
 * The rule looks at ids and dates only, never at scores, and each lake gets its own set of
 * winters, so across lakes every winter stays in the sample. Skipped rows are kept as they are.
 */
export function capSeasons(
  records: RecordSet,
  perLake: number,
  keepAll: ReadonlySet<string>,
  seed = SEASON_SEED,
  /** A season can be picked only with at least this many readings above 0 cm (0: any season with a record). */
  minReadings: (lakeId: string) => number = () => 0,
): RecordSet {
  const positive = new Map<string, number>();
  for (const t of records.thickness) {
    if (t.iceCm <= 0) continue;
    const k = `${t.lake.id}#${seasonOf(t.date)}`;
    positive.set(k, (positive.get(k) ?? 0) + 1);
  }
  const seasons = new Map<string, Set<string>>();
  const add = (id: string, date: string) => {
    const season = seasonOf(date);
    const min = minReadings(id);
    if (min > 0 && !keepAll.has(id) && (positive.get(`${id}#${season}`) ?? 0) < min) return;
    const s = seasons.get(id) ?? new Set<string>();
    s.add(season);
    seasons.set(id, s);
  };
  for (const t of records.thickness) add(t.lake.id, t.date);
  for (const o of records.iceOn) add(o.lake.id, o.iceOn);
  const kept = new Map<string, Set<string>>();
  for (const [id, s] of seasons) {
    if (keepAll.has(id)) {
      kept.set(id, s);
      continue;
    }
    const ranked = [...s].sort((a, b) => hashUnit(`${id}#${a}`, seed) - hashUnit(`${id}#${b}`, seed) || (a < b ? -1 : 1));
    kept.set(id, new Set(ranked.slice(0, perLake)));
  }
  const keep = (id: string, date: string) => kept.get(id)?.has(seasonOf(date)) ?? false;
  return {
    thickness: records.thickness.filter((t) => keep(t.lake.id, t.date)),
    iceOn: records.iceOn.filter((o) => keep(o.lake.id, o.iceOn)),
    skipped: records.skipped,
  };
}

// ---------- SYKE ----------

export interface SykePick {
  siteIds: number[];
  eligible: number;
  rule: string;
}

/**
 * Thickness sites on lakes (a site with no lake number is a river), with a lake-register area,
 * and readings above 0 cm in at least `minSeasons` seasons. From these: up to `small`
 * sites of the "small" size class and `large` sites of the "large" class, each set
 * spread evenly by latitude.
 */
export function pickSykeSites(raw: SykeRaw, w: SampleWindow, opts = { minSeasons: 10, small: 4, large: 4 }): SykePick {
  const { unique, refs } = eligibleSykeSites(raw, w, opts.minSeasons);
  const lat = (id: number) => refs.get(id)!.center.lat;
  const small = spread(unique.filter((id) => refs.get(id)!.depthClass !== 'large'), opts.small, lat);
  const large = spread(unique.filter((id) => refs.get(id)!.depthClass === 'large'), opts.large, lat);
  return {
    siteIds: [...small, ...large],
    eligible: unique.length,
    rule:
      `lake sites (sites with no lake number are rivers and left out) with a register area and ice above 0 cm in at least ${opts.minSeasons} of the ` +
      `seasons; one site per lake; ${opts.small} pond-or-small and ${opts.large} large, each spread evenly by latitude`,
  };
}

/** Every eligible thickness site (one per lake), in site id order. */
export function allSykeSites(raw: SykeRaw, w: SampleWindow, minSeasons = 10): SykePick {
  const { unique } = eligibleSykeSites(raw, w, minSeasons);
  return {
    siteIds: unique,
    eligible: unique.length,
    rule:
      `lake sites (sites with no lake number are rivers and left out) with a register area and ice above 0 cm in at least ${minSeasons} of the ` +
      'seasons; one site per lake (the lowest site id); every such lake',
  };
}

function eligibleSykeSites(raw: SykeRaw, w: SampleWindow, minSeasons: number) {
  const seasons = new Map<number, Set<string>>();
  for (const v of raw.thickness) {
    const d = v.Aika.slice(0, 10);
    if (Number(v.Arvo) > 0 && inWindow(w)(d)) {
      const s = seasons.get(v.Paikka_Id) ?? new Set<string>();
      s.add(seasonOf(d));
      seasons.set(v.Paikka_Id, s);
    }
  }
  const ids = [...seasons].filter(([, s]) => s.size >= minSeasons).map(([id]) => id);
  const refs = sykeLakeRefs(raw, ids);
  const site = new Map(raw.sites.map((s) => [s.Paikka_Id, s]));
  // River sites (Tornionjoki) have no lake number. A name test for "joki" would also drop
  // lakes in places such as Utsjoki, so the lake number decides.
  const eligible = ids.filter((id) => {
    const r = refs.get(id);
    return r && !!site.get(id)?.JarviNro?.trim() && !r.note?.includes('area unknown');
  });
  // One site per lake: the lowest site id.
  const perLake = new Map<string, number>();
  for (const id of [...eligible].sort((a, b) => a - b)) {
    const nro = site.get(id)?.JarviNro ?? String(id);
    if (!perLake.has(nro)) perLake.set(nro, id);
  }
  const unique = [...perLake.values()].sort((a, b) => a - b);
  return { unique, refs };
}

export function sykeSample(raw: SykeRaw, w: SampleWindow, pick: SykePick): RecordSet {
  const all = sykeRecords(raw, { siteIds: pick.siteIds, keepZero: true, minGapDays: 5, source: 'SYKE' });
  const keep = inWindow(w);
  return {
    thickness: all.thickness.filter((t) => keep(t.date)),
    iceOn: all.iceOn.filter((o) => keep(o.iceOn)),
    skipped: all.skipped,
  };
}

// ---------- ECCC Lake Ice Database ----------

export function ecccSample(text: string, w: SampleWindow): ReturnType<typeof ecccRecords> {
  const opts: EcccOptions = { keepDate: inWindow(w), maxLat: 70 };
  return ecccRecords(text, opts);
}

// ---------- MN DNR ----------

/** Lakes with an ice-in date in at least `minSeasons` seasons of the window. */
export function eligibleDnrLakes(rows: DnrIceIn[], w: SampleWindow, minSeasons = 10): { id: string; lat: number }[] {
  const keep = inWindow(w);
  const by = new Map<string, { id: string; lat: number; seasons: Set<string> }>();
  for (const r of rows) {
    if (!keep(r.ice_in_date)) continue;
    const x = by.get(r.id) ?? { id: r.id, lat: r.lat, seasons: new Set<string>() };
    x.seasons.add(seasonOf(r.ice_in_date));
    by.set(r.id, x);
  }
  return [...by.values()].filter((x) => x.seasons.size >= minSeasons).map(({ id, lat }) => ({ id, lat }));
}

/**
 * From the eligible lakes with a LakeFinder area: `small` lakes under 10 km² and
 * `large` lakes of 10 km² or more, each set spread evenly by latitude.
 */
export function pickDnrLakes(
  eligible: { id: string; lat: number }[],
  info: Map<string, DnrLakeInfo>,
  opts = { small: 3, large: 2 },
): string[] {
  const withArea = eligible.filter((x) => info.get(x.id)?.areaAcres);
  const km2 = (id: string) => info.get(id)!.areaAcres! * ACRE_KM2;
  const small = spread(withArea.filter((x) => km2(x.id) < 10), opts.small, (x) => x.lat);
  const large = spread(withArea.filter((x) => km2(x.id) >= 10), opts.large, (x) => x.lat);
  return [...small, ...large].map((x) => x.id);
}

/** Every eligible lake with a LakeFinder area, in id order. */
export function allDnrLakes(eligible: { id: string; lat: number }[], info: Map<string, DnrLakeInfo>): string[] {
  return eligible
    .filter((x) => info.get(x.id)?.areaAcres)
    .map((x) => x.id)
    .sort();
}

export function dnrSample(rows: DnrIceIn[], ids: string[], info: Map<string, DnrLakeInfo>, w: SampleWindow): RecordSet {
  const keep = inWindow(w);
  const set = new Set(ids);
  // One ice-in date per lake and season: the earliest, if the DNR lists more than one.
  const first = new Map<string, DnrIceIn>();
  for (const r of rows) {
    if (!set.has(r.id) || !keep(r.ice_in_date)) continue;
    const k = `${r.id}#${seasonOf(r.ice_in_date)}`;
    const prev = first.get(k);
    if (!prev || r.ice_in_date < prev.ice_in_date) first.set(k, r);
  }
  return dnrRecords([...first.values()], info);
}

// ---------- Wisconsin SCO ----------

export function madisonSample(
  pages: { lake: MadisonLake; html: string }[],
  w: SampleWindow,
  extraWinters: string[] = [],
): RecordSet {
  return madisonRecords(pages, (winter) => {
    const y = Number(winter.slice(0, 4));
    return (y >= w.firstSeason && y <= w.lastSeason) || extraWinters.includes(winter);
  });
}

// ---------- LIAG ----------

/** LIAG lake codes left out, with the reason. */
export const LIAG_EXCLUDE: Record<string, string> = {
  PJD7: 'a mean of several lakes, not one lake',
  NG1: 'Lake Baikal: 31,500 km² and 700 m deep, far outside what the app is for',
  JJM33: 'a bay of Lake Superior',
  RAA3: 'a bay of Lake Michigan',
  DMR1: 'Lake Mendota: taken from the Wisconsin SCO page instead',
  DMR2: 'Lake Monona: taken from the Wisconsin SCO page instead',
  JJM18: 'Lake Wingra: taken from the Wisconsin SCO page instead',
  JJM4: 'Crystal Lake (WI): already in the sample through the ECCC thickness surveys',
};

/**
 * LIAG lakes outside Finland (SYKE covers it) and Minnesota (MN DNR covers it), with
 * ice-on dates in at least `minSeasons` seasons of the window and an area in the LIAG
 * lake table. One lake per region
 * (US state or country): the one with the most seasons, ties broken by lake code.
 */
export function liagSample(dates: string, lakes: string, w: SampleWindow, minSeasons = 3) {
  const keep = inWindow(w);
  const info = liagLakes(lakes);
  const rows = liagIceOn(dates).filter((r) => keep(r.date));
  const records = liagRecords(rows, info).filter((r) => {
    const code = r.lake.id.slice('liag:'.length);
    return !LIAG_EXCLUDE[code] && r.lake.region !== 'Finland' && r.lake.region !== 'Minnesota';
  });
  const byLake = new Map<string, IceOnRecord[]>();
  for (const r of records) byLake.set(r.lake.id, [...(byLake.get(r.lake.id) ?? []), r]);
  const byRegion = new Map<string, IceOnRecord[]>();
  for (const [, list] of [...byLake].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (new Set(list.map((r) => seasonOf(r.iceOn))).size < minSeasons) continue;
    if (list[0].lake.note?.includes('area missing')) continue;
    const region = list[0].lake.region ?? '';
    const prev = byRegion.get(region);
    if (!prev || list.length > prev.length) byRegion.set(region, list);
  }
  const iceOn = [...byRegion.values()].flat();
  return { thickness: [] as ThicknessRecord[], iceOn, skipped: [], regions: [...byRegion.keys()].sort() };
}

// ---------- ECCC Ice Thickness Program ----------

/**
 * Station groups taken from the ECCC Ice Thickness Program: lakes away from the Great Lakes.
 * The Great Lakes shore stations are left out: ECCC does not say whether the hole is in a
 * harbour or bay, and the lake's whole area would make the model treat it as open water of
 * a Great Lake.
 */
export const ITP_GROUPS: readonly ItpGroup[] = ['inland', 'ontario-survey'];
/** Seasons kept per station (the weather budget: one Open-Meteo request per lake-season). */
export const ITP_SEASONS_PER_LAKE = 4;
/**
 * A season can be picked only with this many readings above 0 cm: 3 at a weekly station, so
 * a picked winter has a growth curve; 1 at an Ontario survey lake, which was measured once a year.
 */
export const itpMinReadings = (lakeId: string): number =>
  itpLakeOf(lakeId)?.group === 'ontario-survey' ? 1 : 3;

/**
 * The station entry behind an eccc-itp lake id. The id is the station code, or the lakeKey
 * that stations on one lake share (eccc-itp:great-slave-lake); those stations share a group.
 */
const itpLakeOf = (lakeId: string) => {
  if (!lakeId.startsWith('eccc-itp:')) return undefined;
  const key = lakeId.slice('eccc-itp:'.length);
  return ECCC_ITP_LAKES[key] ?? Object.values(ECCC_ITP_LAKES).find((l) => l.lakeKey === key);
};

/** The station group of an eccc-itp lake id, or null. */
export const itpGroupOf = (lakeId: string): ItpGroup | null => itpLakeOf(lakeId)?.group ?? null;

/** The strata the eccc-itp source seed is balanced on: station group by size class. */
export const itpStratum = (lake: Pick<LakeRef, 'id' | 'depthClass'>): string => `${itpGroupOf(lake.id) ?? 'other'}/${lake.depthClass}`;

/** The smallest seed that balances the eccc-itp lakes alone on itpStratum (SOURCE_SEEDS in split.ts). */
export const chooseItpSeed = (lakes: LakeRef[]): number | null =>
  chooseSeed(lakes.filter((l) => l.id.startsWith('eccc-itp:')), 1, 100_000, itpStratum);

/**
 * The ECCC Ice Thickness Program part of the sample: inland and Ontario survey stations,
 * the loader's own window (1979 to 2016 in practice) and filters, and ITP_SEASONS_PER_LAKE
 * seasons per station by seeded hash. Each record carries the measured snow depth.
 */
export function itpSample(raw: EcccItpRaw, perLake = ITP_SEASONS_PER_LAKE): RecordSet & { lakes: LakeRef[] } {
  const all = ecccItpRecords(raw, { groups: [...ITP_GROUPS], source: 'ECCC Ice Thickness Program' });
  const thickness: ThicknessRecord[] = all.readings.map((r) => (r.snowCm === null ? r.record : { ...r.record, snowCm: r.snowCm }));
  const capped = capSeasons({ thickness, iceOn: [], skipped: all.skipped }, perLake, new Set(), SEASON_SEED, itpMinReadings);
  // The loader and seasonOf agree on September as the season start; checked here once.
  for (const t of capped.thickness) {
    if (Number(seasonOf(t.date).slice(0, 4)) !== itpSeasonStart(t.date)) throw new Error(`season start differs for ${t.date}`);
  }
  return { ...capped, lakes: lakesOf(capped) };
}
