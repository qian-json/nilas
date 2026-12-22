// Splits lakes, not seasons, into a tuning set and a held-out set. No side effects here.
//
// Rule: a lake is held out when a seeded hash of its id, read as a number in [0, 1),
// is below HELD_OUT_SHARE. The rule looks at nothing but the id, so a lake added to
// the sample later lands on its side by the same rule and no existing lake moves.
// Stratification by source and size class is done once, in the choice of seed:
// SPLIT_SEED is the smallest seed from 1 up for which every source-and-size stratum
// of the sample holds out within one lake of a third (see chooseSeed). That choice
// looks only at which lakes exist, never at any score.
import type { LakeRef, RecordSet } from './types';

/**
 * Chosen by chooseSeed on the expanded 102-lake sample of 22 December 2026, with the
 * basin groups below (scripts/backtest/tune.ts -- --split --search-seed). It replaced
 * seed 190, chosen on the first 31-lake sample, before any parameter was tuned. Never
 * change it after tuning has started: every held-out number depends on it.
 */
export const SPLIT_SEED = 1145;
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
 * Sample entries that are basins of one water body. SYKE measures some large lakes at several
 * sites with different lake-register numbers; holding out one basin while tuning on another
 * would leak the same lake into both sides, so each group lands on one side together.
 */
export const SPLIT_GROUPS: Readonly<Record<string, string>> = {
  'syke:402': 'saimaa', // Saimaa
  'syke:405': 'saimaa', // Haukivesi (Saimaa N60+75.80)
  'syke:412': 'saimaa', // Pyhäselkä (Saimaa N60+75.80)
  'syke:473': 'nasijarvi', // Näsijärvi (N60 95.40)x1
  'syke:474': 'nasijarvi', // Näsijärvi (N60 95.40)x2
  'syke:503': 'oulujarvi', // Oulujärvi (N43 122.20)x1
  'syke:2585': 'oulujarvi', // Oulujärvi (N43 122.20)x3
};

/** What the split hashes: the water body's group name, or the lake id. */
export function splitKey(lakeId: string): string {
  const g = SPLIT_GROUPS[lakeId];
  return g ? `group:${g}` : lakeId;
}

export function sideOf(lakeId: string, seed: number = SPLIT_SEED): Side {
  return hashUnit(splitKey(lakeId), seed) < HELD_OUT_SHARE ? 'held-out' : 'tuning';
}

/** The source a lake id came from: the part before the first colon ("syke:458" gives "syke"). */
export function sourceOfLake(lakeId: string): string {
  const i = lakeId.indexOf(':');
  return i > 0 ? lakeId.slice(0, i) : lakeId;
}

export function stratumOf(lake: Pick<LakeRef, 'id' | 'depthClass'>): string {
  return `${sourceOfLake(lake.id)}/${lake.depthClass}`;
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
  lakes: number;
  heldOut: number;
}

export function strataCounts(lakes: LakeRef[], seed: number = SPLIT_SEED): StratumCount[] {
  const m = new Map<string, StratumCount>();
  for (const l of lakes) {
    const k = stratumOf(l);
    const c = m.get(k) ?? { stratum: k, lakes: 0, heldOut: 0 };
    c.lakes++;
    if (sideOf(l.id, seed) === 'held-out') c.heldOut++;
    m.set(k, c);
  }
  return [...m.values()].sort((a, b) => (a.stratum < b.stratum ? -1 : 1));
}

/**
 * Balanced: every stratum holds out floor or ceil of a third of its lakes, and
 * the whole sample holds out within one lake of a third.
 */
export function isBalanced(lakes: LakeRef[], seed: number): boolean {
  for (const c of strataCounts(lakes, seed)) {
    const want = c.lakes * HELD_OUT_SHARE;
    if (c.heldOut < Math.floor(want) || c.heldOut > Math.ceil(want)) return false;
  }
  const total = lakes.filter((l) => sideOf(l.id, seed) === 'held-out').length;
  return Math.abs(total - lakes.length * HELD_OUT_SHARE) <= 1;
}

/** The smallest seed in [from, to] that gives a balanced split, or null. */
export function chooseSeed(lakes: LakeRef[], from = 1, to = 100_000): number | null {
  for (let seed = from; seed <= to; seed++) if (isBalanced(lakes, seed)) return seed;
  return null;
}

/** Only the records on lakes on one side of the split. Skipped rows are kept as they are. */
export function recordsOn(records: RecordSet, side: Side, seed: number = SPLIT_SEED): RecordSet {
  const keep = (l: LakeRef) => sideOf(l.id, seed) === side;
  return {
    thickness: records.thickness.filter((r) => keep(r.lake)),
    iceOn: records.iceOn.filter((r) => keep(r.lake)),
    skipped: records.skipped,
  };
}
