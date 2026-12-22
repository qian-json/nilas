// This winter's lake ice observations (2026-27), for checking the model against
// what lakes are doing now. Two inputs:
//   1. SYKE (Finnish Environment Institute) open data, pulled live: total ice
//      thickness (flag 41) and freeze-up dates (flags 29 and 30), with each
//      site's point and the lake area from the SYKE lake register. CC BY 4.0.
//   2. A hand-entered file, scripts/live-check/data/observed-2026-27.json, for
//      agencies without an API (the Madison lakes from the Wisconsin State
//      Climatology Office, and others as they are found).
// Every row carries the URL it came from and the day it was retrieved.
import { MADISON_LAKES } from '../backtest/sources/wisc';
import type { Downloader } from '../backtest/sources/http';
import {
  SYKE_FLAG,
  SYKE_HYDRO,
  allPages,
  lakesUrl,
  sitesUrl,
  sykeLakeRefs,
  thicknessUrl,
  type SykeEvent,
  type SykeLake,
  type SykeSite,
  type SykeValue,
} from '../backtest/sources/syke';
import type { LakeRef } from '../backtest/types';

/**
 * thickness: total ice measured through a drilled hole (0 cm means open water at the hole).
 * ice-on: the agency's freeze-up (or freeze-over) date.
 * open: the agency said the lake had not frozen over as of `date`.
 */
export type ObservationKind = 'thickness' | 'ice-on' | 'open';

/**
 * Which freeze-up event an ice-on row is. SYKE flag 29 and 30; a freeze-over
 * declaration for the Madison lakes; an SMHI freeze-up date (Isläggning).
 */
export type IceOnEvent = 'whole-view-frozen' | 'permanently-frozen' | 'freeze-over' | 'freeze-up';

export interface Observation {
  /** Stable key: source, site, kind, date. */
  id: string;
  lake: LakeRef;
  kind: ObservationKind;
  /** The day the observation is about, YYYY-MM-DD. */
  date: string;
  /** Total ice, cm. Only for kind "thickness". */
  iceCm?: number;
  /** Only for kind "ice-on". */
  event?: IceOnEvent;
  /** Agency that made or published the observation. */
  sourceName: string;
  /** A URL that returns or shows this observation. */
  sourceUrl: string;
  /** The day the URL was read, YYYY-MM-DD. */
  retrieved: string;
  /** False when the date falls outside the check window; such rows are listed, not scored. */
  inWindow: boolean;
  /** Set when the row is listed but must not be scored, with the reason. */
  unscored?: string;
  note?: string;
}

export interface ObservationFile {
  season: '2026-27';
  /** The day the live pull ran (SYKE rows). */
  retrieved: string;
  window: { from: string; to: string };
  counts: ObservationCounts;
  sources: { name: string; url: string; licence: string }[];
  observations: Observation[];
}

export interface ObservationCounts {
  rows: number;
  inWindow: number;
  /** In the window and without an unscored reason. */
  scorable: number;
  lakes: number;
  sykeSites: number;
  thickness: number;
  iceOn: number;
  open: number;
  byRegion: Record<string, number>;
}

/** Scored window, as the live-check plan sets it: 1 November to the pull date. */
export const WINDOW_FROM = '2026-11-01';
/** SYKE rows are pulled from here, so early freeze-ups show up as out-of-window rows. */
export const PULL_FROM = '2026-09-01';

export const SYKE_NAME = 'SYKE (Finnish Environment Institute), Hydrology API';
export const SYKE_LICENCE = 'CC BY 4.0';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

const q = (s: string) => encodeURIComponent(s).replace(/'/g, '%27');

/** Freeze-up events of both kinds (whole view frozen, permanently frozen) in [from, to). */
export function freezeEventsUrl(from: string, to: string): string {
  const f =
    `(Lippu_id eq ${SYKE_FLAG.wholeViewFrozen} or Lippu_id eq ${SYKE_FLAG.permanentlyFrozen})` +
    ` and Arvo ge datetime'${from}T00:00:00' and Arvo lt datetime'${to}T00:00:00'`;
  return `${SYKE_HYDRO}/JaatJaanlahto?$filter=${q(f)}&$orderby=${q('Paikka_Id,Arvo')}`;
}

/** A URL that returns exactly one thickness reading. */
export function thicknessRowUrl(paikka: number, date: string): string {
  const f = `Paikka_Id eq ${paikka} and Lippu_Id eq ${SYKE_FLAG.totalIce} and Aika eq datetime'${date}T00:00:00'`;
  return `${SYKE_HYDRO}/Jaanpaksuus?$filter=${q(f)}`;
}

/** A URL that returns exactly one freeze-up event. */
export function freezeRowUrl(paikka: number, flag: number, date: string): string {
  const f = `Paikka_Id eq ${paikka} and Lippu_id eq ${flag} and Arvo eq datetime'${date}T00:00:00'`;
  return `${SYKE_HYDRO}/JaatJaanlahto?$filter=${q(f)}`;
}

export interface LiveSykeRaw {
  thickness: SykeValue[];
  freezeUp: SykeEvent[];
  sites: SykeSite[];
  lakes: SykeLake[];
}

/** Downloads this season's SYKE rows from `from` up to and including `today`. About 10 requests. */
export async function fetchLiveSyke(dl: Downloader, from: string, today: string): Promise<LiveSykeRaw> {
  const to = addDays(today, 1);
  const thickness = await allPages<SykeValue>(dl, thicknessUrl(from, to));
  const freezeUp = await allPages<SykeEvent>(dl, freezeEventsUrl(from, to));
  const ids = [...new Set([...thickness, ...freezeUp].map((v) => v.Paikka_Id))].sort((a, b) => a - b);
  const sites: SykeSite[] = [];
  for (let i = 0; i < ids.length; i += 10) sites.push(...(await allPages<SykeSite>(dl, sitesUrl(ids.slice(i, i + 10)))));
  const nros = [...new Set(sites.map((s) => s.JarviNro?.trim()).filter((n): n is string => !!n))].sort();
  const lakes: SykeLake[] = [];
  for (let i = 0; i < nros.length; i += 10) lakes.push(...(await allPages<SykeLake>(dl, lakesUrl(nros.slice(i, i + 10)))));
  return { thickness, freezeUp, sites, lakes };
}

export interface BuildOptions {
  /** Pull date, YYYY-MM-DD. Also the end of the window. */
  retrieved: string;
  windowFrom?: string;
}

export interface Built {
  observations: Observation[];
  /** Rows that could not become observations, and why. Never silently dropped. */
  skipped: { row: string; reason: string }[];
}

/** "Tornionjoki, Pello": joki is Finnish for river. "Jokijärvi" is a lake and does not match. */
const RIVER = /joki(,|\s|$)/i;

/** Why a SYKE site cannot stand for a lake in the model, or null. */
export function sykeUnscored(lake: LakeRef): string | null {
  if (RIVER.test(lake.name ?? '')) return 'river site, not a lake';
  if (/area unknown/.test(lake.note ?? '')) return 'lake area unknown in the SYKE lake register, so the size class would be a guess';
  return null;
}

/**
 * SYKE sites that have no lake number but stand on the same water as another
 * site that has one. The lake register area of that other site is used.
 * 4033 "Lokka, ylä": its SYKE record names the sub-basin "Lokan tekojärven la"
 * (H_Vesal_Id 4599), the same as site 3721 "Lokan tekojärvi", and the two
 * points are 1.1 km apart on the Lokka reservoir.
 */
export const SAME_WATER_AS: ReadonlyMap<number, number> = new Map([[4033, 3721]]);

/** Gives a site with no register area the area of the site named in SAME_WATER_AS, when that site has one. */
export function borrowArea(refs: Map<number, LakeRef>, pairs: ReadonlyMap<number, number> = SAME_WATER_AS): void {
  for (const [id, donorId] of pairs) {
    const ref = refs.get(id);
    const donor = refs.get(donorId);
    if (!ref || !donor || !/area unknown/.test(ref.note ?? '') || /area unknown/.test(donor.note ?? '')) continue;
    const coord = (ref.note ?? '').split(';')[0];
    refs.set(id, {
      ...ref,
      areaKm2: donor.areaKm2,
      depthClass: donor.depthClass,
      note: `${coord}; area ${donor.areaKm2.toFixed(2)} km² from the SYKE lake register entry of site ${donorId} (${donor.name}), on the same water`,
    });
  }
}

const num = (v: SykeValue['Arvo']): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Turns the raw SYKE replies into observations. Pure. */
export function sykeObservations(raw: LiveSykeRaw, opts: BuildOptions): Built {
  const from = opts.windowFrom ?? WINDOW_FROM;
  const inWindow = (d: string) => d >= from && d <= opts.retrieved;
  const ids = [...new Set([...raw.thickness, ...raw.freezeUp].map((v) => v.Paikka_Id))].sort((a, b) => a - b);
  const refs = sykeLakeRefs(raw, ids);
  borrowArea(refs);
  const out: Built = { observations: [], skipped: [] };
  const unscored = (lake: LakeRef) => {
    const why = sykeUnscored(lake);
    return why ? { unscored: why } : {};
  };
  const seen = new Set<string>();
  const push = (o: Observation) => {
    if (seen.has(o.id)) return;
    seen.add(o.id);
    out.observations.push(o);
  };

  for (const v of raw.thickness) {
    const date = v.Aika.slice(0, 10);
    const row = `thickness site ${v.Paikka_Id} ${v.Aika}`;
    if (v.Lippu_Id !== SYKE_FLAG.totalIce) continue;
    const lake = refs.get(v.Paikka_Id);
    if (!lake) {
      out.skipped.push({ row, reason: 'site has no usable coordinates in SYKE or the lake register' });
      continue;
    }
    const cm = num(v.Arvo);
    if (cm === null || cm < 0 || !DATE.test(date)) {
      out.skipped.push({ row, reason: `no usable value (${String(v.Arvo)})` });
      continue;
    }
    push({
      id: `syke:${v.Paikka_Id}:thickness:${date}`,
      lake,
      kind: 'thickness',
      date,
      iceCm: cm,
      sourceName: SYKE_NAME,
      sourceUrl: thicknessRowUrl(v.Paikka_Id, date),
      retrieved: opts.retrieved,
      inWindow: inWindow(date),
      ...unscored(lake),
      ...(cm === 0 ? { note: 'reading of 0 cm: open water at the hole' } : {}),
    });
  }

  for (const v of raw.freezeUp) {
    const date = typeof v.Arvo === 'string' ? v.Arvo.slice(0, 10) : '';
    const row = `freeze-up site ${v.Paikka_Id} flag ${v.Lippu_id} ${String(v.Arvo)}`;
    const event: IceOnEvent | null =
      v.Lippu_id === SYKE_FLAG.wholeViewFrozen
        ? 'whole-view-frozen'
        : v.Lippu_id === SYKE_FLAG.permanentlyFrozen
          ? 'permanently-frozen'
          : null;
    if (!event) continue;
    if (!DATE.test(date)) {
      out.skipped.push({ row, reason: 'no usable date' });
      continue;
    }
    const lake = refs.get(v.Paikka_Id);
    if (!lake) {
      out.skipped.push({ row, reason: 'site has no usable coordinates in SYKE or the lake register' });
      continue;
    }
    push({
      id: `syke:${v.Paikka_Id}:ice-on-${v.Lippu_id}:${date}`,
      lake,
      kind: 'ice-on',
      date,
      event,
      sourceName: SYKE_NAME,
      sourceUrl: freezeRowUrl(v.Paikka_Id, v.Lippu_id, date),
      retrieved: opts.retrieved,
      inWindow: inWindow(date),
      ...unscored(lake),
    });
  }
  return out;
}

/** One row of the hand-entered file. The lake is either a known id or written out in full. */
export interface HandRow {
  lakeId?: string;
  lake?: LakeRef;
  kind: ObservationKind;
  date: string;
  iceCm?: number;
  event?: IceOnEvent;
  sourceName: string;
  sourceUrl: string;
  retrieved: string;
  /** Listed but not scored, with the reason. */
  unscored?: string;
  note?: string;
}

export interface HandFile {
  about?: string;
  observations: HandRow[];
}

/** Lakes a hand row may name by id instead of writing the lake out. */
export const KNOWN_LAKES: ReadonlyMap<string, LakeRef> = new Map(MADISON_LAKES.map((m) => [m.ref.id, m.ref]));

const KINDS: ObservationKind[] = ['thickness', 'ice-on', 'open'];
const EVENTS: IceOnEvent[] = ['whole-view-frozen', 'permanently-frozen', 'freeze-over', 'freeze-up'];

/** Checks and expands the hand-entered rows. Throws with every problem listed, so a bad row is never scored. */
export function handObservations(file: HandFile, opts: BuildOptions): Observation[] {
  const from = opts.windowFrom ?? WINDOW_FROM;
  const problems: string[] = [];
  const out: Observation[] = [];
  (file.observations ?? []).forEach((r, i) => {
    const at = `hand row ${i + 1}`;
    const lake = r.lake ?? (r.lakeId ? KNOWN_LAKES.get(r.lakeId) : undefined);
    const bad: string[] = [];
    if (!lake) bad.push(r.lakeId ? `unknown lakeId "${r.lakeId}"` : 'no lake or lakeId');
    else if (!Number.isFinite(lake.center?.lat) || !Number.isFinite(lake.center?.lon) || !(lake.areaKm2 > 0))
      bad.push('lake needs center.lat, center.lon and areaKm2');
    if (!KINDS.includes(r.kind)) bad.push(`kind must be one of ${KINDS.join(', ')}`);
    if (!DATE.test(r.date ?? '')) bad.push('date must be YYYY-MM-DD');
    if (!DATE.test(r.retrieved ?? '')) bad.push('retrieved must be YYYY-MM-DD');
    if (DATE.test(r.date ?? '') && DATE.test(r.retrieved ?? '') && r.date > r.retrieved)
      bad.push('date is after the day it was retrieved');
    if (!/^https?:\/\/\S+$/.test(r.sourceUrl ?? '')) bad.push('sourceUrl must be an http(s) URL');
    if (!r.sourceName?.trim()) bad.push('sourceName is empty');
    if (r.kind === 'thickness' && !(typeof r.iceCm === 'number' && r.iceCm >= 0)) bad.push('thickness rows need iceCm >= 0');
    if (r.kind !== 'thickness' && r.iceCm !== undefined) bad.push('iceCm only belongs on thickness rows');
    if (r.kind === 'ice-on' && !EVENTS.includes(r.event as IceOnEvent)) bad.push(`ice-on rows need event: ${EVENTS.join(', ')}`);
    if (bad.length) {
      problems.push(`${at}: ${bad.join('; ')}`);
      return;
    }
    const l = lake as LakeRef;
    out.push({
      id: `${l.id}:${r.kind}:${r.date}`,
      lake: l,
      kind: r.kind,
      date: r.date,
      ...(r.kind === 'thickness' ? { iceCm: r.iceCm } : {}),
      ...(r.kind === 'ice-on' ? { event: r.event } : {}),
      sourceName: r.sourceName.trim(),
      sourceUrl: r.sourceUrl,
      retrieved: r.retrieved,
      inWindow: r.date >= from && r.date <= opts.retrieved,
      ...(r.unscored ? { unscored: r.unscored } : {}),
      ...(r.note ? { note: r.note } : {}),
    });
  });
  if (problems.length) throw new Error(`observed-2026-27.json has bad rows:\n${problems.join('\n')}`);
  return out;
}

const regionOf = (o: Observation) => o.lake.region ?? 'unknown';

/** Joins SYKE and hand rows into one file. Every row must have a URL and a retrieval date. */
export function mergeObservations(
  syke: Observation[],
  hand: Observation[],
  opts: BuildOptions & { sources?: ObservationFile['sources'] },
): ObservationFile {
  const byId = new Map<string, Observation>();
  for (const o of [...syke, ...hand]) {
    if (byId.has(o.id)) throw new Error(`two observations share the id ${o.id}`);
    if (!o.sourceUrl || !DATE.test(o.retrieved)) throw new Error(`observation ${o.id} has no source URL or retrieval date`);
    byId.set(o.id, o);
  }
  const observations = [...byId.values()].sort(
    (a, b) => regionOf(a).localeCompare(regionOf(b)) || a.lake.id.localeCompare(b.lake.id) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
  const byRegion: Record<string, number> = {};
  for (const o of observations) byRegion[regionOf(o)] = (byRegion[regionOf(o)] ?? 0) + 1;
  const counts: ObservationCounts = {
    rows: observations.length,
    inWindow: observations.filter((o) => o.inWindow).length,
    scorable: observations.filter((o) => o.inWindow && !o.unscored).length,
    lakes: new Set(observations.map((o) => o.lake.id)).size,
    sykeSites: new Set(observations.filter((o) => o.lake.id.startsWith('syke:')).map((o) => o.lake.id)).size,
    thickness: observations.filter((o) => o.kind === 'thickness').length,
    iceOn: observations.filter((o) => o.kind === 'ice-on').length,
    open: observations.filter((o) => o.kind === 'open').length,
    byRegion,
  };
  const sources = opts.sources ?? [
    { name: SYKE_NAME, url: `${SYKE_HYDRO}/`, licence: SYKE_LICENCE },
    ...[...new Set(hand.map((o) => o.sourceName))].map((name) => ({
      name,
      url: hand.find((o) => o.sourceName === name)!.sourceUrl,
      licence: 'public web page; no licence stated',
    })),
  ];
  return {
    season: '2026-27',
    retrieved: opts.retrieved,
    window: { from: opts.windowFrom ?? WINDOW_FROM, to: opts.retrieved },
    counts,
    sources,
    observations,
  };
}
