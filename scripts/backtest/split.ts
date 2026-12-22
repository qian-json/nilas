// Splits lakes, not seasons, into a tuning set and a held-out set. No side effects here.
//
// Rule: a lake is held out when a seeded hash of its split key, read as a number in
// [0, 1), is below HELD_OUT_SHARE. The key is the lake's group in SPLIT_GROUPS (basins of
// one water body, and lakes that share a weather cell), else the lake id. The rule looks
// at nothing but the key, so a lake added to the sample later lands on its side by the
// same rule and no existing lake moves. A new lake that shares a weather cell with a
// lake already in the sample must join that lake's group: weatherCellConflicts finds
// such lakes, and tune.ts refuses to score until SPLIT_GROUPS lists them.
// Stratification by source and size class is done once, in the choice of seed:
// SPLIT_SEED is the smallest seed from 1 up for which every source-and-size stratum
// holds out within one group of a third of its groups (see chooseSeed). That choice
// looks only at which lakes exist, never at any score.
import type { LakeRef, RecordSet } from './types';

/**
 * Chosen by chooseSeed on the expanded 102-lake sample of 22 December 2026, with the
 * basin and weather-cell groups below (scripts/backtest/tune.ts -- --split --search-seed).
 * It replaced seed 1145 (basin groups only), which put lakes of one weather cell on both
 * sides, and seed 190 (first 31-lake sample). Both were replaced before any parameter was
 * tuned. Never change it after tuning has started: every held-out number depends on it.
 */
export const SPLIT_SEED = 279;
export const HELD_OUT_SHARE = 1 / 3;

export type Side = 'tuning' | 'held-out';

/** 32-bit FNV-1a over the UTF-16 code units, then the murmur3 finalizer to spread the bits. */
function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** The lake's place in [0, 1) under a seed. */
export function hashUnit(lakeId: string, seed: number): number {
  return hash32(`${seed}:${lakeId}`) / 2 ** 32;
}

/**
 * Lakes this close in both latitude and longitude share an ERA5 weather cell (0.25°), so
 * their winters move together. Holding out one while tuning on its neighbour would let the
 * tuning fit the held-out lake's weather. scripts/learn/eval.py uses the same distance.
 */
export const CELL_DEG = 0.25;

/**
 * Lakes that land on one side together. Basins: SYKE measures some large lakes at several
 * sites with different lake-register numbers. Weather cells: every group of sample lakes
 * linked by CELL_DEG (weatherCellGroups on the 102-lake sample of 22 December 2026).
 * Each group is hashed once, as "group:<name>".
 */
export const SPLIT_GROUPS: Readonly<Record<string, string>> = {
  // Basins of one water body.
  'syke:402': 'saimaa', // Saimaa
  'syke:405': 'saimaa', // Haukivesi (Saimaa N60+75.80)
  'syke:412': 'saimaa', // Pyhäselkä (Saimaa N60+75.80)
  'syke:473': 'nasijarvi', // Näsijärvi (N60 95.40)x1
  'syke:474': 'nasijarvi', // Näsijärvi (N60 95.40)x2
  'syke:503': 'oulujarvi', // Oulujärvi (N43 122.20)x1
  'syke:2585': 'oulujarvi', // Oulujärvi (N43 122.20)x3
  // One weather cell (CELL_DEG), named after the group's smallest lake id.
  'mndnr:01014600': 'cell:mndnr:01014600', // Ripple
  'mndnr:01015900': 'cell:mndnr:01014600', // Farm Island
  'mndnr:18007000': 'cell:mndnr:01014600', // Hamlet
  'mndnr:18009600': 'cell:mndnr:01014600', // Upper South Long
  'mndnr:18031000': 'cell:mndnr:01014600', // Whitefish
  'mndnr:18034200': 'cell:mndnr:01014600', // Lougee
  'mndnr:48000200': 'cell:mndnr:01014600', // Mille Lacs
  'mndnr:03035800': 'cell:mndnr:03035800', // Fox
  'mndnr:03038300': 'cell:mndnr:03035800', // Long
  'mndnr:56032800': 'cell:mndnr:03035800', // Little McDonald
  'mndnr:56033500': 'cell:mndnr:03035800', // Paul
  'mndnr:56035800': 'cell:mndnr:03035800', // Scalp
  'mndnr:10001500': 'cell:mndnr:10001500', // Virginia
  'mndnr:10005900': 'cell:mndnr:10001500', // Waconia
  'mndnr:10008400': 'cell:mndnr:10001500', // Burandt
  'mndnr:19002900': 'cell:mndnr:10001500', // Lee
  'mndnr:27004700': 'cell:mndnr:10001500', // Bush
  'mndnr:27013300': 'cell:mndnr:10001500', // Minnetonka
  'mndnr:21010300': 'cell:mndnr:21010300', // Cowdrey
  'mndnr:21010600': 'cell:mndnr:21010300', // Latoka
  'mndnr:29007300': 'cell:mndnr:29007300', // Owl
  'mndnr:29014200': 'cell:mndnr:29007300', // Duck
  'mndnr:29015100': 'cell:mndnr:29007300', // Mantrap
  'mndnr:29016100': 'cell:mndnr:29007300', // Long
  'mndnr:29025000': 'cell:mndnr:29007300', // Portage
  'mndnr:46003000': 'cell:mndnr:46003000', // Budd
  'mndnr:46003100': 'cell:mndnr:46003000', // Hall
  'mndnr:62000700': 'cell:mndnr:62000700', // Gervais
  'mndnr:82016700': 'cell:mndnr:62000700', // White Bear
  'mndnr:86016800': 'cell:mndnr:86016800', // Locke
  'mndnr:86027300': 'cell:mndnr:86016800', // French
  'wisc:mendota': 'cell:wisc:mendota', // Lake Mendota
  'wisc:monona': 'cell:wisc:mendota', // Lake Monona
  'wisc:wingra': 'cell:wisc:mendota', // Lake Wingra
  // ECCC Ice Thickness Program (added 22 December 2026, after SPLIT_SEED was fixed; see
  // SOURCE_SEEDS). Two stations on Great Slave Lake, and the Ontario survey lakes linked by
  // CELL_DEG. No station shares a weather cell with a lake that was already in the sample.
  'eccc-itp:YFL': 'great-slave', // Fort Reliance
  'eccc-itp:YZF': 'great-slave', // Yellowknife
  'eccc-itp:T01': 'cell:eccc-itp:T01', // Kennisis
  'eccc-itp:T02': 'cell:eccc-itp:T01', // Halls
  'eccc-itp:T04': 'cell:eccc-itp:T01', // Kashagawigamog
  'eccc-itp:T05': 'cell:eccc-itp:T01', // Gooderham
  'eccc-itp:T14': 'cell:eccc-itp:T01', // Stony
  'eccc-itp:T15': 'cell:eccc-itp:T01', // Eels
  'eccc-itp:T16': 'cell:eccc-itp:T01', // Jack
  'eccc-itp:T17': 'cell:eccc-itp:T01', // Anstruther
  'eccc-itp:T07': 'cell:eccc-itp:T07', // Balsam
  'eccc-itp:T09': 'cell:eccc-itp:T07', // Sturgeon
  'eccc-itp:T10': 'cell:eccc-itp:T07', // Pigeon
  'eccc-itp:T11': 'cell:eccc-itp:T07', // Buckhorn
  'eccc-itp:T22': 'cell:eccc-itp:T07', // Canal
  'eccc-itp:T25': 'cell:eccc-itp:T25', // Couchiching
  'eccc-itp:T26': 'cell:eccc-itp:T25', // Sparrow
  'eccc-itp:T27': 'cell:eccc-itp:T27', // Six Mile
  'eccc-itp:T28': 'cell:eccc-itp:T27', // Gloucester Pool
};

/**
 * Sources added to the sample after SPLIT_SEED was fixed hash with a seed of their own, so
 * no lake placed before moves. Each seed is the smallest one from 1 up for which that
 * source's lakes alone are balanced (isBalanced with the source's own strata), chosen from
 * lake ids, groups and sizes only, before any of the source's lakes was scored.
 * - eccc-itp: strata are the loader's station group (inland, ontario-survey) by size class,
 *   because a weekly station gives about 20 readings a season and a survey lake one. Under
 *   SPLIT_SEED only 1 of the 14 inland units (Great Slave Lake, 2 stations) would have been
 *   held out, and no weekly station south of 60° N.
 */
export const SOURCE_SEEDS: Readonly<Record<string, number>> = {
  'eccc-itp': 12,
};

/** The seed a lake's side is drawn with: its source's own seed, else SPLIT_SEED. */
export function seedFor(lakeId: string): number {
  return SOURCE_SEEDS[sourceOfLake(lakeId)] ?? SPLIT_SEED;
}

/** What the split hashes: the water body's group name, or the lake id. */
export function splitKey(lakeId: string): string {
  const g = SPLIT_GROUPS[lakeId];
  return g ? `group:${g}` : lakeId;
}

/** The lake's side. Without a seed: the split in use (seedFor). With one: that seed, for seed searches. */
export function sideOf(lakeId: string, seed?: number): Side {
  return hashUnit(splitKey(lakeId), seed ?? seedFor(lakeId)) < HELD_OUT_SHARE ? 'held-out' : 'tuning';
}

/** The source a lake id came from: the part before the first colon ("syke:458" gives "syke"). */
export function sourceOfLake(lakeId: string): string {
  const i = lakeId.indexOf(':');
  return i > 0 ? lakeId.slice(0, i) : lakeId;
}

export function stratumOf(lake: Pick<LakeRef, 'id' | 'depthClass'>): string {
  return `${sourceOfLake(lake.id)}/${lake.depthClass}`;
}

type Placed = Pick<LakeRef, 'id' | 'center'>;

const nearCell = (a: Placed, b: Placed) =>
  Math.abs(a.center.lat - b.center.lat) <= CELL_DEG && Math.abs(a.center.lon - b.center.lon) <= CELL_DEG;

/**
 * Lakes linked by a shared weather cell (CELL_DEG in both latitude and longitude), joined
 * transitively. Only groups of two or more, each sorted by id, in order of their first id.
 */
export function weatherCellGroups(lakes: Placed[]): string[][] {
  const ids = [...new Set(lakes.map((l) => l.id))].sort();
  const at = new Map(lakes.map((l) => [l.id, l]));
  const parent = new Map(ids.map((id) => [id, id]));
  const find = (id: string): string => {
    let r = id;
    while (parent.get(r) !== r) r = parent.get(r)!;
    return r;
  };
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      if (!nearCell(at.get(ids[i])!, at.get(ids[j])!)) continue;
      const a = find(ids[i]);
      const b = find(ids[j]);
      if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
    }
  }
  const out = new Map<string, string[]>();
  for (const id of ids) out.set(find(id), [...(out.get(find(id)) ?? []), id]);
  return [...out.values()].filter((g) => g.length > 1);
}

/**
 * Pairs of lakes in one weather cell that SPLIT_GROUPS does not put in one group. Empty
 * when the table is up to date for these lakes. Scoring with a pair here would let a
 * held-out lake share its weather with a tuning lake.
 */
export function weatherCellConflicts(lakes: Placed[]): [string, string][] {
  const sorted = [...lakes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out: [string, string][] = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i];
      const b = sorted[j];
      if (a.id !== b.id && nearCell(a, b) && splitKey(a.id) !== splitKey(b.id)) out.push([a.id, b.id]);
    }
  }
  return out;
}

/** Throws when weatherCellConflicts finds a pair, naming the pairs and the fix. */
export function assertSplitGroups(lakes: Placed[]): void {
  const bad = weatherCellConflicts(lakes);
  if (bad.length === 0) return;
  const list = bad.map(([a, b]) => `${a} and ${b}`).join('; ');
  throw new Error(`SPLIT_GROUPS in scripts/backtest/split.ts misses lakes that share a weather cell: ${list}. Add each new lake to its neighbour's group.`);
}

/** The unit the split places: one split key and its lakes. */
export interface SplitUnit {
  key: string;
  lakes: LakeRef[];
  /** Stratum of the unit's largest lake by area (ties: smallest id). */
  stratum: string;
}

export type StratumFn = (lake: LakeRef) => string;

export function splitUnits(lakes: LakeRef[], stratum: StratumFn = stratumOf): SplitUnit[] {
  const m = new Map<string, LakeRef[]>();
  for (const l of lakes) m.set(splitKey(l.id), [...(m.get(splitKey(l.id)) ?? []), l]);
  return [...m]
    .map(([key, ls]) => {
      const big = [...ls].sort((a, b) => b.areaKm2 - a.areaKm2 || (a.id < b.id ? -1 : 1))[0];
      return { key, lakes: ls, stratum: stratum(big) };
    })
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** Each lake once, by id, in id order. */
export function lakesOf(records: Pick<RecordSet, 'thickness' | 'iceOn'>): LakeRef[] {
  const m = new Map<string, LakeRef>();
  for (const r of records.thickness) if (!m.has(r.lake.id)) m.set(r.lake.id, r.lake);
  for (const r of records.iceOn) if (!m.has(r.lake.id)) m.set(r.lake.id, r.lake);
  return [...m.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export interface StratumCount {
  stratum: string;
  /** Split units (groups, or single lakes) in the stratum, and how many are held out. */
  groups: number;
  heldOut: number;
  lakes: number;
  lakesHeldOut: number;
}

/** Units per stratum and how many are held out; without a seed, under the split in use (seedFor). */
export function strataCounts(lakes: LakeRef[], seed?: number, stratum: StratumFn = stratumOf): StratumCount[] {
  const m = new Map<string, StratumCount>();
  for (const u of splitUnits(lakes, stratum)) {
    const c = m.get(u.stratum) ?? { stratum: u.stratum, groups: 0, heldOut: 0, lakes: 0, lakesHeldOut: 0 };
    const held = hashUnit(u.key, seed ?? seedFor(u.lakes[0].id)) < HELD_OUT_SHARE;
    c.groups++;
    c.lakes += u.lakes.length;
    if (held) {
      c.heldOut++;
      c.lakesHeldOut += u.lakes.length;
    }
    m.set(u.stratum, c);
  }
  return [...m.values()].sort((a, b) => (a.stratum < b.stratum ? -1 : 1));
}

/**
 * Balanced: every stratum holds out floor or ceil of a third of its groups, and the
 * whole sample holds out within one group of a third of its groups.
 */
export function isBalanced(lakes: LakeRef[], seed: number, stratum: StratumFn = stratumOf): boolean {
  const counts = strataCounts(lakes, seed, stratum);
  for (const c of counts) {
    const want = c.groups * HELD_OUT_SHARE;
    if (c.heldOut < Math.floor(want) || c.heldOut > Math.ceil(want)) return false;
  }
  const groups = counts.reduce((n, c) => n + c.groups, 0);
  const held = counts.reduce((n, c) => n + c.heldOut, 0);
  return Math.abs(held - groups * HELD_OUT_SHARE) <= 1;
}

/** The smallest seed in [from, to] that gives a balanced split, or null. */
export function chooseSeed(lakes: LakeRef[], from = 1, to = 100_000, stratum: StratumFn = stratumOf): number | null {
  for (let seed = from; seed <= to; seed++) if (isBalanced(lakes, seed, stratum)) return seed;
  return null;
}

/** Only the records on lakes on one side of the split. Skipped rows are kept as they are. */
export function recordsOn(records: RecordSet, side: Side, seed?: number): RecordSet {
  const keep = (l: LakeRef) => sideOf(l.id, seed) === side;
  return {
    thickness: records.thickness.filter((r) => keep(r.lake)),
    iceOn: records.iceOn.filter((r) => keep(r.lake)),
    skipped: records.skipped,
  };
}
