// NSIDC G00803: GLERL Great Lakes Ice Thickness Data Base, 1966-1979 (F. E. Sleator, NOAA
// Great Lakes Environmental Research Laboratory). Weekly ice thickness at bays, harbours
// and inland lakes around the upper Great Lakes, winters 1965-66 to 1978-79, with the
// total split into lake ice (clear, "black" ice) and snow ice (white ice), plus snow depth.
//   https://nsidc.org/data/g00803/versions/1   files: https://noaadata.apps.nsidc.org/NOAA/G00803/
// No licence is stated. NSIDC's condition: "you must cite the use of this data set".
//
// Units. ice.txt in thickness.tar says data1.dat is "English units" (inches) and data2.dat
// "metric units" (cm); display_ice2.f reads data2.dat with three-digit thickness fields.
// The values agree: on the 6,627 dates in both files, lake ice and snow ice in data2 are
// round(inches x 2.54) in every case. data2.dat also holds 1977-78 and 1978-79, which
// data1.dat lacks. This loader reads data2.dat.
import { depthClassFor } from '../../../src/core/lake/depth';
import type { IceOnRecord, LakeRef, RecordSet, ThicknessRecord } from '../types';
import type { Downloader } from './http';

export const GLERL_LICENCE =
  'No licence stated; NSIDC requires citation: Sleator, F. E. (1995). GLERL Great Lakes Ice Thickness Data Base, 1966-1979 (G00803, Version 1). NSIDC. https://doi.org/10.7265/N5KW5CXG';

const BASE = 'https://noaadata.apps.nsidc.org/NOAA/G00803/';
export const GLERL_URLS = {
  /** Metric file, cm. 7,547 lines. */
  metric: `${BASE}data2.dat`,
  /** English file, inches. 6,627 lines, ends with 1976-77. Not read by the loader. */
  english: `${BASE}data1.dat`,
  stations: `${BASE}ice.loc`,
} as const;

/** Every season in the file: winters 1965-66 to 1978-79. */
export const GLERL_WINDOW = { firstSeason: 1965, lastSeason: 1978 } as const;
export interface GlerlWindow {
  firstSeason: number;
  lastSeason: number;
}

// ---------- ice.loc ----------

export interface GlerlStation {
  station: number;
  name: string;
  lat: number;
  lon: number;
  /**
   * ice.loc has a "1" in column 72 on 30 lines, all in Ontario. Neither ice.txt nor the
   * Fortran reads it (the station line is A50); its meaning is not documented.
   */
  flag: boolean;
}

/** Stations of ice.loc. Coordinates are written as degrees and minutes: N47-57/W084-52. */
export function parseGlerlStations(text: string): { stations: GlerlStation[]; bad: { line: number; text: string }[] } {
  const stations: GlerlStation[] = [];
  const bad: { line: number; text: string }[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (raw.trim() === '') return;
    const m = /^(\d{3}) (.{30}) ?N(\d\d)-(\d\d)\/W(\d{3})-(\d\d)\s*(1?)\s*$/.exec(raw);
    if (!m) {
      bad.push({ line: i + 1, text: raw });
      return;
    }
    stations.push({
      station: Number(m[1]),
      name: m[2].trim(),
      lat: Math.round((Number(m[3]) + Number(m[4]) / 60) * 1e4) / 1e4,
      lon: -Math.round((Number(m[5]) + Number(m[6]) / 60) * 1e4) / 1e4,
      flag: m[7] === '1',
    });
  });
  return { stations, bad };
}

// ---------- data1.dat / data2.dat ----------

/** ice.txt table 1. */
export const GLERL_LAYER = { 1: 'snow', 2: 'slush', 3: 'snow ice', 4: 'lake ice', 5: 'water', 6: 'frozen rain' } as const;
/** ice.txt table 4. */
export const GLERL_EVENT = {
  1: 'skim ice at measurement site',
  2: 'freeze over at measurement site',
  3: 'shore moat',
  4: 'breakup',
  5: 'ice free',
  6: 'unnatural breakup (ice breaker, etc.)',
  7: 'measurement site moved to new location',
} as const;

export type GlerlUnits = 'cm' | 'in';

/**
 * One line of a data file. Thicknesses are in the file's units; null where the field is
 * blank. Columns follow format 100 in display_ice1.f (inches) and display_ice2.f (cm).
 */
export interface GlerlRow {
  line: number;
  station: number;
  /** YYYY-MM-DD; years are 19yy. */
  date: string;
  /** "E" in column 11: the thickness was estimated. */
  estimated: boolean;
  total: number | null;
  /** Lake ice: clear ice grown from the water below. */
  lakeIce: number | null;
  /** Snow ice: white ice from slush or flooded snow. */
  snowIce: number | null;
  /** Up to four extra layers, code from GLERL_LAYER. */
  layers: { code: number; thickness: number | null }[];
  /** ice.txt: "the distance from the top of the water surface to the bottom of the ice sheet". */
  waterLevel: number | null;
  /** Snow on the ice. */
  snowDepth: number | null;
  /** Snow condition codes (ice.txt table 2), one digit each, as written. */
  snowCondition: string;
  /** Ice condition codes (ice.txt table 3) as written; 10 and 11 are two-digit codes, so not split. */
  iceCondition: string;
  /** Event code (table 4) and the day and month it happened. */
  event: { code: number; day: number | null; month: number | null } | null;
  /** Visual observation code (table 5). */
  visual: number | null;
}

/** Column spans, 0-based start and end (exclusive), for each file. */
const COLS: Record<GlerlUnits, { total: [number, number]; lake: [number, number]; snow: [number, number] }> = {
  in: { total: [11, 13], lake: [14, 16], snow: [17, 19] },
  cm: { total: [11, 14], lake: [14, 17], snow: [17, 20] },
};

const field = (s: string, [a, b]: [number, number]): number | null => {
  const t = s.slice(a, b).trim();
  if (t === '') return null;
  return /^\d+$/.test(t) ? Number(t) : NaN;
};

const validDate = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Parses a data file. Lines that are not a station and a real date go to `bad`. */
export function parseGlerlData(text: string, units: GlerlUnits): { rows: GlerlRow[]; bad: { line: number; reason: string }[] } {
  const c = COLS[units];
  const rows: GlerlRow[] = [];
  const bad: { line: number; reason: string }[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    if (raw.trim() === '') return;
    const s = raw.padEnd(80, ' ');
    const head = /^(\d{3})\d(\d\d)(\d\d)(\d\d)$/.exec(s.slice(0, 10));
    if (!head) {
      bad.push({ line, reason: 'line without a station and a date' });
      return;
    }
    const y = 1900 + Number(head[2]);
    const m = Number(head[3]);
    const d = Number(head[4]);
    if (!validDate(y, m, d)) {
      bad.push({ line, reason: 'date that does not exist' });
      return;
    }
    const layers: GlerlRow['layers'] = [];
    for (let k = 0; k < 4; k++) {
      const code = field(s, [20 + 3 * k, 21 + 3 * k]);
      const thickness = field(s, [21 + 3 * k, 23 + 3 * k]);
      if (code !== null || thickness !== null) layers.push({ code: code ?? NaN, thickness });
    }
    const ec = field(s, [49, 50]);
    rows.push({
      line,
      station: Number(head[1]),
      date: iso(y, m, d),
      estimated: s[10] === 'E',
      total: field(s, c.total),
      lakeIce: field(s, c.lake),
      snowIce: field(s, c.snow),
      layers,
      waterLevel: field(s, [33, 35]),
      snowDepth: field(s, [36, 38]),
      snowCondition: s.slice(39, 42).trim(),
      iceCondition: s.slice(44, 47).trim(),
      event: ec === null ? null : { code: ec, day: field(s, [50, 52]), month: field(s, [52, 54]) },
      visual: field(s, [55, 56]),
    });
  });
  return { rows, bad };
}

/**
 * The calendar date of a row's event. The file gives only day and month, so the year is
 * the one that puts the event nearest the observation date. Null when the day or month is
 * missing or impossible.
 */
export function eventDate(row: Pick<GlerlRow, 'date' | 'event'>): { date: string; daysBeforeRow: number } | null {
  const e = row.event;
  if (!e || e.day === null || e.month === null || Number.isNaN(e.day) || Number.isNaN(e.month)) return null;
  const rowY = Number(row.date.slice(0, 4));
  const rowT = Date.parse(row.date);
  let best: { date: string; daysBeforeRow: number } | null = null;
  for (const y of [rowY - 1, rowY, rowY + 1]) {
    if (!validDate(y, e.month, e.day)) continue;
    const date = iso(y, e.month, e.day);
    const days = Math.round((rowT - Date.parse(date)) / 86_400_000);
    if (!best || Math.abs(days) < Math.abs(best.daysBeforeRow)) best = { date, daysBeforeRow: days };
  }
  return best;
}

// ---------- sites ----------

/**
 * - inland: a lake with its own basin, away from the Great Lakes shore.
 * - connected: a lake or lagoon joined to a Great Lake by a channel (Portage Lake, Muskegon
 *   Lake, North Pond); it freezes as a lake, but Great Lakes water and boats reach it.
 * - great-lakes: a bay, harbour, dock or point on a Great Lake or Lake St. Clair. The
 *   site's freezing depends on the bay, not the whole lake, so the whole lake's area does
 *   not describe it.
 * - inland-bay: a bay of a large inland lake (Pitijawabik Bay of Lake Nipigon). The bay
 *   freezes before the open lake, so the lake's area does not describe it.
 * - river: a site on the St. Marys River or one of its river lakes; the water flows.
 */
export type GlerlGroup = 'inland' | 'inland-bay' | 'connected' | 'great-lakes' | 'river';

export interface GlerlSite {
  /** Water body the site is on. */
  lake: string;
  group: GlerlGroup;
  /**
   * km², or null when no outline of that name was found near the point; such sites give
   * no records. For great-lakes and inland-bay sites this is the whole lake.
   */
  areaKm2: number | null;
  /** Where the area was read on 22 Dec 2026, or why there is none. */
  areaSource: string;
  /** State or province. */
  region: string;
  /** Sites on the same lake share this; it becomes the lake id. Defaults to the station number. */
  lakeKey?: string;
  /** What is uncertain about this site. */
  doubt?: string;
}


// ---------- records ----------

/** Start year of the season a date belongs to: September starts a season. */
export function seasonStart(date: string): number {
  const y = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= 9 ? y : y - 1;
}

/**
 * Rows ice.txt calls unreliable: "The metric unit data for station 127 on December 23,
 * 1970 contained an invalid data type ... The English data for this day appears to be
 * unreliable as well."
 */
export const GLERL_BAD_ROWS = [{ station: 127, date: '1970-12-23' }] as const;

export interface GlerlRaw {
  /** data2.dat (cm). */
  data: string;
  /** ice.loc. */
  stations: string;
}

export interface GlerlOptions {
  window?: GlerlWindow;
  /** Groups to keep. Default: inland only. */
  groups?: GlerlGroup[];
  /** Keep readings flagged "E" (estimated). */
  keepEstimated?: boolean;
  /** Keep readings of 0 cm. */
  keepZero?: boolean;
  /** Freeze-over events more than this many days from their row are dropped. */
  maxEventLagDays?: number;
  keepStation?: (station: number) => boolean;
  source?: string;
}

/** A kept thickness reading with the layers ThicknessRecord has no room for. */
export interface GlerlReading {
  record: ThicknessRecord;
  station: number;
  /** Lake ice (clear, black ice), cm. */
  blackCm: number | null;
  /** Snow ice (white ice), cm. */
  whiteCm: number | null;
  /** Snow on the ice, cm. */
  snowCm: number | null;
  /** Water surface to the bottom of the ice, cm (ice.txt). Total minus this is the freeboard. */
  waterLevelCm: number | null;
  layers: GlerlRow['layers'];
  iceCondition: string;
}

/** A "freeze over at measurement site" event, before the earliest-per-season rule. */
export interface GlerlFreezeOver {
  station: number;
  date: string;
  rowLine: number;
}

export interface GlerlRecordSet extends RecordSet {
  /** One per thickness record, same order. */
  readings: GlerlReading[];
  /** Every freeze-over event kept, all of them, for other rules than "earliest". */
  freezeOvers: GlerlFreezeOver[];
}

export function glerlLakeRef(st: GlerlStation, site: GlerlSite & { areaKm2: number }): LakeRef {
  return {
    id: `glerl:${site.lakeKey ?? st.station}`,
    name: site.lake,
    center: { lat: st.lat, lon: st.lon },
    depthClass: depthClassFor(site.areaKm2),
    areaKm2: site.areaKm2,
    region: site.region,
    note:
      `GLERL G00803 station ${st.station} "${st.name}" (${site.group}); point from ice.loc (to the minute); ` +
      `area ${site.areaKm2} km² from ${site.areaSource}` +
      (site.group === 'great-lakes' || site.group === 'inland-bay' ? '; a bay or harbour site: the whole lake area does not describe it' : '') +
      (site.doubt ? `; ${site.doubt}` : ''),
  };
}

/** Thickness readings with black, white and snow, and freeze-over dates. Pure. */
export function glerlRecords(raw: GlerlRaw, opts: GlerlOptions = {}, sites: Record<number, GlerlSite> = GLERL_SITES): GlerlRecordSet {
  const source = opts.source ?? 'GLERL G00803';
  const w = opts.window ?? GLERL_WINDOW;
  const groups = new Set<GlerlGroup>(opts.groups ?? ['inland']);
  const maxLag = opts.maxEventLagDays ?? 31;
  const out: GlerlRecordSet = { thickness: [], iceOn: [], skipped: [], readings: [], freezeOvers: [] };
  const skip = (reason: string, line: number | null = null) => out.skipped.push({ source, line, reason });

  const loc = parseGlerlStations(raw.stations);
  for (const b of loc.bad) skip(`ice.loc line ${b.line} not read`);
  const byNumber = new Map(loc.stations.map((s) => [s.station, s]));
  const data = parseGlerlData(raw.data, 'cm');
  for (const b of data.bad) skip(b.reason, b.line);
  const badRows = new Set(GLERL_BAD_ROWS.map((b) => `${b.station} ${b.date}`));

  const firstFreeze = new Map<string, { ref: LakeRef; date: string }>();
  const noted = new Set<number>();
  for (const r of data.rows) {
    const st = byNumber.get(r.station);
    const site = sites[r.station];
    if (!st || !site) {
      if (!noted.has(r.station)) {
        noted.add(r.station);
        skip(!st ? `station ${r.station}: not in ice.loc, no position` : `station ${r.station}: not in the site table`);
      }
      continue;
    }
    if (!groups.has(site.group) || (opts.keepStation && !opts.keepStation(r.station))) continue;
    const areaKm2 = site.areaKm2;
    if (areaKm2 === null) {
      if (!noted.has(r.station)) {
        noted.add(r.station);
        skip(`station ${r.station}: no lake area (${site.areaSource})`);
      }
      continue;
    }
    const season = seasonStart(r.date);
    if (season < w.firstSeason || season > w.lastSeason) continue;
    const ref = glerlLakeRef(st, { ...site, areaKm2 });

    if (r.event?.code === 2) {
      const ev = eventDate(r);
      if (!ev) skip('freeze-over event without a usable day and month', r.line);
      else if (Math.abs(ev.daysBeforeRow) > maxLag) skip(`freeze-over event ${ev.daysBeforeRow} days from its row`, r.line);
      else {
        out.freezeOvers.push({ station: r.station, date: ev.date, rowLine: r.line });
        const key = `${ref.id} ${seasonStart(ev.date)}`;
        const prev = firstFreeze.get(key);
        if (!prev || ev.date < prev.date) firstFreeze.set(key, { ref, date: ev.date });
      }
    }

    if (r.total === null) continue; // an event or a visual note without a measurement
    if (badRows.has(`${r.station} ${r.date}`)) {
      skip('row ice.txt calls unreliable', r.line);
      continue;
    }
    if (Number.isNaN(r.total)) {
      skip('total thickness is not a number', r.line);
      continue;
    }
    if (r.total === 0 && !opts.keepZero) {
      skip('reading of 0 cm', r.line);
      continue;
    }
    if (r.estimated && !opts.keepEstimated) {
      skip('thickness flagged as estimated (E)', r.line);
      continue;
    }
    const num = (v: number | null) => (v === null || Number.isNaN(v) ? null : v);
    const record: ThicknessRecord = { lake: ref, date: r.date, iceCm: r.total, source };
    out.thickness.push(record);
    out.readings.push({
      record,
      station: r.station,
      blackCm: num(r.lakeIce),
      whiteCm: num(r.snowIce),
      snowCm: num(r.snowDepth),
      waterLevelCm: num(r.waterLevel),
      layers: r.layers,
      iceCondition: r.iceCondition,
    });
  }
  for (const { ref, date } of [...firstFreeze.values()].sort((a, b) => (a.ref.id + a.date < b.ref.id + b.date ? -1 : 1))) {
    const rec: IceOnRecord = { lake: ref, iceOn: date, source };
    out.iceOn.push(rec);
  }
  return out;
}

// ---------- load ----------

/** Downloads (or reads from the cache) data2.dat and ice.loc. 610 KB in all. */
export async function fetchGlerl(dl: Downloader): Promise<GlerlRaw> {
  return {
    data: await dl.text(GLERL_URLS.metric, { accept: 'text/plain' }),
    stations: await dl.text(GLERL_URLS.stations, { accept: 'text/plain' }),
  };
}

// ---------- site table ----------

const GL = {
  superior: { lake: 'Lake Superior', areaKm2: 82350, areaSource: 'Wikidata Q1066' },
  michigan: { lake: 'Lake Michigan', areaKm2: 57750, areaSource: 'Wikidata Q1169' },
  huron: { lake: 'Lake Huron', areaKm2: 59600, areaSource: 'Wikidata Q1383' },
  erie: { lake: 'Lake Erie', areaKm2: 25744, areaSource: 'Wikidata Q5492' },
  ontario: { lake: 'Lake Ontario', areaKm2: 18529, areaSource: 'Wikidata Q1062' },
  stClair: { lake: 'Lake St. Clair', areaKm2: 1114, areaSource: 'Wikidata Q736707' },
} as const;
const gl = (which: keyof typeof GL, region: string, doubt?: string): GlerlSite => ({ ...GL[which], group: 'great-lakes', region, ...(doubt ? { doubt } : {}) });
const lake = (name: string, areaKm2: number, areaSource: string, region: string, more: Partial<GlerlSite> = {}): GlerlSite => ({
  lake: name,
  group: 'inland',
  areaKm2,
  areaSource,
  region,
  ...more,
});
const noArea = (name: string, region: string, why: string, group: GlerlGroup = 'inland'): GlerlSite => ({
  lake: name,
  group,
  areaKm2: null,
  areaSource: why,
  region,
});
const far = (km: number) => `the outline found lies ${km} km from the ice.loc point; the name is the only match within 40 km`;
const RIVER = 'river site; no lake area';

/**
 * Every station in ice.loc, with the water body it is on. Areas were read on 22 Dec 2026:
 * Wikidata area statements where they exist (and agree with OpenStreetMap within 1%),
 * otherwise the OpenStreetMap outline found by Nominatim near the ice.loc point (spherical
 * area of the polygon). Rule: the outline's name matches the station and its edge lies
 * within 3 km of the point, which ice.loc gives to the minute; between 3 and 12 km only
 * when no other lake of that name was found, with a doubt. Otherwise the area is null.
 */
export const GLERL_SITES: Record<number, GlerlSite> = {
  // Ontario, Lake Superior side
  100: gl('superior', 'Ontario'),
  101: lake('Wawa Lake', 6.722, 'OpenStreetMap way 356784831', 'Ontario'),
  102: lake('Dog Lake', 53, 'Wikidata Q14638478 (OpenStreetMap relation 4096400: 53.1)', 'Ontario'),
  103: noArea('Red Rock Lake', 'Ontario', 'no lake of that name within 40 km of the point'),
  104: gl('superior', 'Ontario'),
  105: lake('Carp Lake', 1.14, 'OpenStreetMap relation 3565734', 'Ontario'),
  106: gl('superior', 'Ontario'),
  107: noArea('Haviland Lake', 'Ontario', 'no lake of that name near the point; Haviland Bay of Lake Superior is near'),
  141: gl('superior', 'Ontario', 'Fort William is now part of Thunder Bay; the site is taken to be the harbour'),
  142: lake('Whitefish Lake', 30, 'Wikidata Q7995881 (OpenStreetMap relation 7413805: 29.9)', 'Ontario'),
  143: lake('White Otter Lake', 85.51, 'OpenStreetMap relation 8015248', 'Ontario'),
  144: lake('Loon Lake', 2.388, 'OpenStreetMap way 71960044', 'Ontario'),
  145: gl('superior', 'Ontario'),
  146: noArea('MacKeaclin Lake', 'Ontario', 'no lake of that name found'),
  147: gl('superior', 'Ontario'),
  148: lake('Walker Lake', 1.485, 'OpenStreetMap relation 4116493', 'Ontario', { doubt: far(7.8) }),
  149: gl('superior', 'Ontario'),
  150: lake('Three Finger Lake', 0.233, 'OpenStreetMap way 71963990', 'Ontario', { doubt: far(4.5) }),
  151: noArea('Garden Lake', 'Ontario', 'the nearest Garden Lake outline is 14 km from the point'),
  155: gl('superior', 'Ontario'),
  158: lake('White Lake', 60.81, 'OpenStreetMap relation 6517936', 'Ontario'),
  159: noArea('Kenogamisis Lake', 'Ontario', 'Kenogamisis Lake lies 45 km north of the ice.loc point (N49-14); the point may be mistyped'),
  160: lake('Leonard Lake', 0.149, 'OpenStreetMap relation 14344684', 'Ontario', { doubt: far(5) }),
  161: lake('Loch Lomond', 15.75, 'OpenStreetMap relation 6452039', 'Ontario'),
  162: { lake: 'Lake Nipigon', group: 'inland-bay', areaKm2: 4848, areaSource: 'Wikidata Q122184', region: 'Ontario', doubt: 'Pitijawabik Bay of Lake Nipigon' },
  163: gl('superior', 'Ontario'),
  300: lake('Lauzon Lake', 22.01, 'OpenStreetMap relation 3442002', 'Ontario'),
  403: gl('erie', 'Ontario', 'Rondeau Bay is closed off from Lake Erie by a sand spit'),
  404: gl('erie', 'Ontario'),
  405: gl('erie', 'Ontario', 'Fort Erie is at the head of the Niagara River; the site may be in flowing water'),
  // Michigan, Lake Superior side and St. Marys River
  108: gl('superior', 'Michigan', 'near the head of the St. Marys River; the site may be in river water'),
  109: gl('superior', 'Ontario', 'Gros Cap is at the head of the St. Marys River'),
  111: lake('Pendills Lake', 0.878, 'OpenStreetMap relation 1941771', 'Michigan'),
  112: gl('superior', 'Michigan'),
  113: lake('Hulbert Lake', 2.278, 'OpenStreetMap way 143516770', 'Michigan'),
  114: gl('superior', 'Michigan'),
  115: noArea('Warners Lake', 'Michigan', 'no lake of that name found near the point'),
  116: lake('Bodi Lake', 1.179, 'OpenStreetMap way 143415678', 'Michigan'),
  117: { ...lake('Little Lake', 0.369, 'OpenStreetMap way 143253116', 'Michigan'), group: 'connected', doubt: 'joined to Lake Superior by the Little Lake Harbor channel' },
  118: lake('Muskallonge Lake', 3.208, 'OpenStreetMap way 143516820', 'Michigan'),
  119: gl('superior', 'Michigan'),
  120: gl('superior', 'Michigan'),
  121: gl('superior', 'Michigan'),
  122: lake('Pine Lake', 1.114, 'OpenStreetMap relation 19782499', 'Michigan'),
  123: gl('superior', 'Michigan'),
  124: lake('Lake Fanny Hooe', 0.942, 'OpenStreetMap way 34367914', 'Michigan'),
  125: gl('superior', 'Michigan'),
  126: lake('Bear Lake', 0.401, 'OpenStreetMap way 34405066', 'Michigan'),
  127: { ...lake('Portage Lake', 35.9, 'OpenStreetMap relation 137276', 'Michigan'), group: 'connected', doubt: 'part of the Keweenaw Waterway, open to Lake Superior at both ends' },
  128: lake('Lake Gogebic', 52.75, 'OpenStreetMap relation 137993', 'Michigan'),
  140: gl('superior', 'Michigan', 'Washington Harbor, Isle Royale'),
  152: gl('superior', 'Michigan'),
  153: gl('superior', 'Michigan'),
  154: lake('Lake Independence', 8.285, 'OpenStreetMap relation 134784', 'Michigan'),
  164: gl('superior', 'Michigan', 'near the head of the St. Marys River; the site may be in river water'),
  168: gl('superior', 'Michigan'),
  169: gl('superior', 'Michigan'),
  // Wisconsin and Minnesota, Lake Superior side
  129: gl('superior', 'Wisconsin'),
  130: gl('superior', 'Wisconsin'),
  131: gl('superior', 'Wisconsin'),
  132: gl('superior', 'Minnesota'),
  133: lake('Shagawa Lake', 9.371, 'OpenStreetMap relation 400858', 'Minnesota', { lakeKey: 'shagawa' }),
  134: gl('superior', 'Minnesota'),
  135: lake('Lax Lake', 1.179, 'OpenStreetMap way 34365265', 'Minnesota'),
  136: lake('Devil Track Lake', 7.456, 'OpenStreetMap relation 122175', 'Minnesota'),
  137: gl('superior', 'Minnesota'),
  138: gl('superior', 'Minnesota'),
  139: lake('Teal Lake', 0.292, 'OpenStreetMap way 33797441', 'Minnesota'),
  156: noArea('Rice Lake', 'Minnesota', 'OpenStreetMap returns only the city of Rice Lake near the point'),
  157: gl('superior', 'Wisconsin'),
  165: lake('Shagawa Lake', 9.371, 'OpenStreetMap relation 400858', 'Minnesota', { lakeKey: 'shagawa', doubt: 'a second site on Shagawa Lake (FWPCA)' }),
  166: gl('superior', 'Minnesota'),
  167: gl('superior', 'Minnesota'),
  170: gl('superior', 'Minnesota'),
  // Lake Michigan side
  200: gl('michigan', 'Wisconsin'),
  201: gl('michigan', 'Wisconsin'),
  202: gl('michigan', 'Wisconsin'),
  203: lake('Europe Lake', 1.195, 'OpenStreetMap relation 10336429', 'Wisconsin'),
  204: noArea('Gibson Lake', 'Michigan', 'the nearest Gibson Lake outline is 21 km from the point'),
  205: lake('Lake Michigamme', 17.37, 'Wikidata Q3215057 (OpenStreetMap relation 1936306: 17.26)', 'Michigan'),
  206: lake('Lake Antoine', 2.998, 'OpenStreetMap way 143061760', 'Michigan', { doubt: far(10.6) }),
  207: noArea('Long Lake', 'Michigan', 'several lakes of that name; the nearest is 7 km from the point'),
  209: gl('michigan', 'Michigan'),
  210: lake('Big Island Lake', 0.565, 'OpenStreetMap relation 1941764', 'Michigan', { doubt: far(6.4) }),
  211: lake('Indian Lake', 34.93, 'OpenStreetMap relation 1947156', 'Michigan'),
  212: gl('michigan', 'Michigan'),
  213: lake("Barney's Lake", 0.131, 'OpenStreetMap way 227199890', 'Michigan', { doubt: 'on Beaver Island' }),
  214: gl('michigan', 'Michigan'),
  215: { ...lake('Lake Charlevoix', 69.5, 'OpenStreetMap relation 1723398', 'Michigan'), group: 'connected', doubt: 'joined to Lake Michigan through Round Lake and the Pine River channel' },
  216: lake('Florence Lake', 0.312, 'OpenStreetMap way 5067971', 'Michigan', { doubt: 'on South Manitou Island' }),
  217: lake('Crystal Lake', 39.94, 'OpenStreetMap way 41311866', 'Michigan'),
  218: { ...lake('Muskegon Lake', 16.8, 'Wikidata Q6942761 (OpenStreetMap relation 2270266: 17.0)', 'Michigan'), group: 'connected', doubt: 'joined to Lake Michigan by a navigation channel; the site is Snug Harbor' },
  219: gl('michigan', 'Michigan'),
  220: gl('michigan', 'Michigan'),
  // Lake Huron side and St. Marys River
  301: noArea('Lake George (St. Marys River)', 'Michigan', RIVER, 'river'),
  302: noArea('Munuscong Lake (St. Marys River)', 'Michigan', RIVER, 'river'),
  303: noArea('Raber Bay (St. Marys River)', 'Michigan', RIVER, 'river'),
  304: gl('huron', 'Michigan'),
  305: lake('Chain Lake', 1.327, 'OpenStreetMap relation 19102325', 'Michigan'),
  306: gl('huron', 'Michigan', 'Straits of Mackinac; Lake Michigan meets Lake Huron here'),
  307: gl('huron', 'Michigan'),
  308: gl('huron', 'Michigan'),
  309: gl('huron', 'Michigan'),
  310: gl('huron', 'Michigan'),
  312: lake('Caribou Lake', 3.351, 'OpenStreetMap relation 1945721', 'Michigan'),
  313: noArea('Twin Lake', 'Michigan', 'no lake of that name found on Bois Blanc Island near the point'),
  314: noArea('St. Marys River at DeTour', 'Michigan', RIVER, 'river'),
  // Lake Erie, Lake St. Clair, Lake Ontario
  400: gl('erie', 'Pennsylvania', 'Erie Harbor (Presque Isle Bay), closed off from Lake Erie by a sand spit'),
  401: gl('erie', 'Ohio'),
  402: gl('erie', 'Michigan'),
  406: gl('erie', 'New York'),
  407: lake('Hoyt Lake', 0.104, 'OpenStreetMap relation 9372131', 'New York', { doubt: 'station "Delaware Lake-Buffalo"; Hoyt Lake is the lake in Delaware Park, 3.1 km from the point' }),
  408: gl('erie', 'Ohio'),
  410: gl('stClair', 'Michigan'),
  411: gl('stClair', 'Michigan'),
  500: { ...lake('Irondequoit Bay', 6.711, 'OpenStreetMap relation 4207227', 'New York'), group: 'connected', doubt: 'a bay of Lake Ontario behind a sand bar, joined by a narrow outlet' },
  501: { ...lake('Little Sodus Bay', 3.029, 'OpenStreetMap relation 4206507', 'New York'), group: 'connected', doubt: 'a bay of Lake Ontario joined by a narrow outlet' },
  502: noArea('North Pond', 'New York', 'no outline of that name found; likely North Sandy Pond, a lagoon of Lake Ontario', 'connected'),
  503: gl('ontario', 'New York'),
  504: gl('ontario', 'New York'),
  505: gl('ontario', 'New York'),
};
