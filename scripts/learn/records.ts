// The measured records the learned correction trains on: the backtest's expanded sample
// (scripts/backtest/sample-records.ts), optionally with every SYKE season instead of the
// capped subset, plus a seeded subset of SMHI's Swedish thickness lakes.
import { hashUnit } from '../backtest/split';
import { downloader, EXTRA_SOURCES, fetchAllSources, FIRST_SEASON, LAST_SEASON } from '../backtest/sources';
import { allSykeSites, sykeSample, type SampleWindow } from '../backtest/sources/sample';
import { seasonStart as smhiSeason } from '../backtest/sources/smhi';
import { loadSample } from '../backtest/sample-records';
import type { RecordSet } from '../backtest/types';

/** SMHI seasons kept per thickness lake, chosen by a seeded hash (see pickSmhi). */
export const SMHI_SEASONS_PER_LAKE = 4;
/** A season counts for SMHI only with at least this many readings above 0 cm. */
export const SMHI_MIN_READINGS = 3;
/** Seed for the SMHI season pick. Fixed once, from nothing but lake ids and seasons. */
export const SMHI_SEASON_SEED = 2027;

export interface LoadOptions {
  /** Never touch the network; a missing source file is an error. */
  offline?: boolean;
  /** "capped": the backtest's 8 seasons per added SYKE lake. "all": every season of the window. */
  sykeSeasons?: 'capped' | 'all';
  /** SMHI seasons per thickness lake; 0 leaves SMHI out. */
  smhiSeasons?: number;
}

export type Part = [name: string, thickness: number, iceOn: number];

const isSyke = (id: string) => id.startsWith('syke:');

/**
 * SMHI records of `perLake` seasons for each thickness lake. Eligible seasons have at
 * least SMHI_MIN_READINGS readings above 0 cm; among them the lowest seeded hash of lake id
 * and season wins. The rule reads ids, dates and counts, never model scores. Freeze-up
 * dates are kept only for the same lakes and seasons, so they add no weather requests.
 */
export function pickSmhi(all: RecordSet, perLake: number, seed = SMHI_SEASON_SEED): RecordSet {
  const counts = new Map<string, Map<number, number>>();
  for (const t of all.thickness) {
    if (t.iceCm <= 0) continue;
    const m = counts.get(t.lake.id) ?? new Map<number, number>();
    const s = smhiSeason(t.date);
    m.set(s, (m.get(s) ?? 0) + 1);
    counts.set(t.lake.id, m);
  }
  const kept = new Set<string>();
  for (const [id, m] of counts) {
    const eligible = [...m].filter(([, n]) => n >= SMHI_MIN_READINGS).map(([s]) => s);
    eligible.sort((a, b) => hashUnit(`${id}#${a}`, seed) - hashUnit(`${id}#${b}`, seed) || a - b);
    for (const s of eligible.slice(0, perLake)) kept.add(`${id}#${s}`);
  }
  return {
    thickness: all.thickness.filter((t) => kept.has(`${t.lake.id}#${smhiSeason(t.date)}`)),
    iceOn: all.iceOn.filter((o) => kept.has(`${o.lake.id}#${smhiSeason(o.iceOn)}`)),
    skipped: [],
  };
}

export async function learnRecords(opts: LoadOptions = {}): Promise<{ records: RecordSet; parts: Part[] }> {
  const sample = await loadSample({ offline: opts.offline });
  const records: RecordSet = {
    thickness: [...sample.records.thickness],
    iceOn: [...sample.records.iceOn],
    skipped: [...sample.records.skipped],
  };
  const parts: Part[] = sample.parts.map((p) => [p.name, p.thickness, p.iceOn]);
  const dl = downloader({ offline: opts.offline });

  if (opts.sykeSeasons === 'all') {
    // Same lakes and the same record builder as the backtest, without the season cap, so
    // the runs the backtest already fetched keep their exact weather URLs.
    const w: SampleWindow = { firstSeason: FIRST_SEASON, lastSeason: LAST_SEASON };
    const raw = await fetchAllSources(dl);
    const syke = sykeSample(raw.syke, w, allSykeSites(raw.syke, w));
    records.thickness = [...syke.thickness, ...records.thickness.filter((t) => !isSyke(t.lake.id))];
    records.iceOn = [...syke.iceOn, ...records.iceOn.filter((o) => !isSyke(o.lake.id))];
    parts[parts.findIndex((p) => p[0] === 'SYKE')] = ['SYKE (every season)', syke.thickness.length, syke.iceOn.length];
  }

  const perLake = opts.smhiSeasons ?? 0;
  if (perLake > 0) {
    const raw = await EXTRA_SOURCES.smhi.fetch(dl);
    const smhi = pickSmhi(EXTRA_SOURCES.smhi.records(raw, { keepZero: true }), perLake);
    records.thickness.push(...smhi.thickness);
    records.iceOn.push(...smhi.iceOn);
    parts.push([`SMHI (${perLake} seasons a lake)`, smhi.thickness.length, smhi.iceOn.length]);
  }
  return { records, parts };
}
