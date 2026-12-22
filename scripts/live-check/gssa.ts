// Yellowknife ice tests of winter 2026-27 with the day each site was measured.
// The Great Slave Snowmobile Association (GSSA) tests the ice for the City of
// Yellowknife about once a week and writes the date of each test in its table.
// The city page (https://www.yellowknife.ca/ice-safety-information) shows the
// readings of the last table under "Recorded as of December 07, 2026" with no
// dates. Cabin Radio published three of the association's tables as images;
// they are typed in below by hand, one entry per table row, as written.
// A ditto mark in the date column is written out as the date it repeats.
import type { LakeRef } from '../backtest/types';
import { INCH_CM } from './agencies';
import type { HandRow } from './observations';

export interface GssaReading {
  /** The site as the table names it. */
  site: string;
  /** Lake id in the live check, or null when the table names no lake the check can place. */
  lakeId: string | null;
  inches: number;
  /** Metres from shore, or 'middle'. */
  distance: number | 'middle';
  /** The day in the table's date column, YYYY-MM-DD. */
  date: string;
  /** The note written beside the row, as written. */
  note?: string;
}

export interface GssaTable {
  /** The day the association sent the table out, YYYY-MM-DD. */
  published: string;
  /** Cabin Radio's article that shows the table. */
  articleUrl: string;
  /** The article's publication time, as its page gives it. */
  articlePublished: string;
  /** An archived copy of the article (the live page answers scripts with HTTP 403). */
  archiveUrl: string;
  /** The table image. */
  imageUrl: string;
  readings: GssaReading[];
}

export const GSSA_SOURCE = 'Great Slave Snowmobile Association, ice assessment table';

const T = (published: string, articleUrl: string, articlePublished: string, archiveStamp: string, image: string, readings: GssaReading[]): GssaTable => ({
  published,
  articleUrl,
  articlePublished,
  archiveUrl: `https://web.archive.org/web/${archiveStamp}/${articleUrl}`,
  imageUrl: `https://i0.wp.com/cabinradio.ca/wp-content/uploads/${image}`,
  readings,
});

const OPEN = 'open water';
const OPEN_FAR = 'open water visible at a distance from shore';

/** The three tables, oldest first. Read from the images on 22 Dec 2026. */
export const GSSA_TABLES: GssaTable[] = [
  T(
    '2026-11-09',
    'https://cabinradio.ca/319384/news/yellowknife/yellowknife-here-are-your-first-ice-measurements-for-fall-2026/',
    '2026-11-09T16:56:14-06:00',
    '20261113015543',
    '2026/11/Screenshot-2026-11-09-at-4.45.11-PM.png',
    [
      { site: '34 Morrison Dr. (Back Bay)', lakeId: 'yk:back-bay', inches: 1, distance: 0, date: '2026-11-08', note: OPEN },
      { site: 'Wardair Dock (Back Bay)', lakeId: 'yk:back-bay', inches: 3, distance: 0, date: '2026-11-08', note: 'overflow' },
      { site: 'Dettah Ice Road (School Draw)', lakeId: 'yk:yellowknife-bay', inches: 0, distance: 0, date: '2026-11-08', note: OPEN },
      { site: 'Niven Lake', lakeId: 'yk:niven', inches: 5, distance: 5, date: '2026-11-08' },
      { site: 'Yellowknife Bay (Boat Launch)', lakeId: 'yk:yellowknife-bay', inches: 0, distance: 0, date: '2026-11-08', note: OPEN },
      { site: 'Yellowknife Bay (by Air Tindi)', lakeId: 'yk:yellowknife-bay', inches: 0, distance: 0, date: '2026-11-08', note: OPEN },
      { site: 'Yellowknife Bay (Gov Dock)', lakeId: 'yk:yellowknife-bay', inches: 0, distance: 0, date: '2026-11-08', note: OPEN },
      { site: 'Fault Lake', lakeId: 'yk:fault', inches: 5, distance: 10, date: '2026-11-08' },
      { site: 'Long Lake (Float Plane Launch)', lakeId: 'yk:long', inches: 4, distance: 0, date: '2026-11-08', note: OPEN },
      { site: 'Long Lake (Boat Launch)', lakeId: 'yk:long', inches: 5, distance: 0, date: '2026-11-08', note: OPEN },
      { site: 'Stock Lake (Jackfish) bottom of sliding hill', lakeId: 'yk:jackfish', inches: 3, distance: 5, date: '2026-11-08' },
      { site: 'Frame Lake (by Cityhall)', lakeId: 'yk:frame', inches: 5.5, distance: 30, date: '2026-11-08', note: 'distance written as 30 over a struck-out 100' },
      { site: 'Frame Lake (by Co-op)', lakeId: 'yk:frame', inches: 4.5, distance: 15, date: '2026-11-08' },
      { site: 'Kam Lake (by City Garage)', lakeId: 'yk:kam', inches: 3, distance: 7.5, date: '2026-11-08' },
      { site: 'Kam Lake (off of Curry Drive)', lakeId: 'yk:kam', inches: 5, distance: 30, date: '2026-11-08', note: OPEN_FAR },
      { site: 'Grace Lake (Off 180 Kam Lake Rd.)', lakeId: 'yk:grace', inches: 2.5, distance: 0, date: '2026-11-08', note: OPEN_FAR },
      { site: 'Grace Lake (203 Grace Lake blvd)', lakeId: 'yk:grace', inches: 1.5, distance: 0, date: '2026-11-07', note: OPEN_FAR },
      { site: 'Lake behind Kasteel Drive', lakeId: null, inches: 5.5, distance: 30, date: '2026-11-08' },
      { site: 'Range Lake (behind Shell)', lakeId: 'yk:range', inches: 4.5, distance: 15, date: '2026-11-08' },
      { site: 'Range Lake (by Parker Field)', lakeId: 'yk:range', inches: 5, distance: 30, date: '2026-11-08' },
      { site: 'Rat Lake', lakeId: 'yk:rat', inches: 5, distance: 30, date: '2026-11-08' },
    ],
  ),
  T(
    '2026-11-30',
    'https://cabinradio.ca/323870/news/yellowknife/most-yellowknife-lakes-reach-six-inch-safe-ice-thickness/',
    '2026-11-30T12:14:04-06:00',
    '20261202054534',
    '2026/11/Screenshot-2026-11-30-at-12.07.55-PM.png',
    [
      { site: '34 Morrison Dr. (Back Bay)', lakeId: 'yk:back-bay', inches: 7, distance: 150, date: '2026-11-29' },
      { site: 'Wardair Dock (Back Bay)', lakeId: 'yk:back-bay', inches: 7, distance: 180, date: '2026-11-29' },
      { site: 'Dettah Ice Road (School Draw)', lakeId: 'yk:yellowknife-bay', inches: 6, distance: 400, date: '2026-11-22' },
      { site: 'Niven Lake', lakeId: 'yk:niven', inches: 6, distance: 'middle', date: '2026-11-22' },
      { site: 'Yellowknife Bay (Boat Launch)', lakeId: 'yk:yellowknife-bay', inches: 8, distance: 210, date: '2026-11-29' },
      { site: 'Yellowknife Bay (by Air Tindi)', lakeId: 'yk:yellowknife-bay', inches: 8.5, distance: 180, date: '2026-11-29' },
      { site: 'Yellowknife Bay (Gov Dock)', lakeId: 'yk:yellowknife-bay', inches: 8, distance: 'middle', date: '2026-11-29' },
      { site: 'Fault Lake', lakeId: 'yk:fault', inches: 6, distance: 'middle', date: '2026-11-29' },
      { site: 'Long Lake (Float Plane Launch)', lakeId: 'yk:long', inches: 7.5, distance: 210, date: '2026-11-29' },
      { site: 'Long Lake (Boat Launch)', lakeId: 'yk:long', inches: 7, distance: 270, date: '2026-11-29' },
      { site: 'Stock Lake (Jackfish) bottom of sliding hill', lakeId: 'yk:jackfish', inches: 5, distance: 30, date: '2026-11-29' },
      { site: 'Frame Lake (by Cityhall)', lakeId: 'yk:frame', inches: 7, distance: 250, date: '2026-11-29' },
      { site: 'Frame Lake (by Co-op)', lakeId: 'yk:frame', inches: 6.5, distance: 200, date: '2026-11-29', note: 'overflow' },
      { site: 'Kam Lake (by City Garage)', lakeId: 'yk:kam', inches: 5.5, distance: 100, date: '2026-11-29' },
      { site: 'Kam Lake (off of Curry Drive)', lakeId: 'yk:kam', inches: 8, distance: 300, date: '2026-11-29', note: 'overflow' },
      { site: 'Grace Lake (Off 180 Kam Lake Rd.)', lakeId: 'yk:grace', inches: 7, distance: 250, date: '2026-11-29' },
      { site: 'Grace Lake (209 Grace Lake blvd)', lakeId: 'yk:grace', inches: 7, distance: 'middle', date: '2026-11-29' },
      { site: 'Lake behind Kasteel Drive', lakeId: null, inches: 6, distance: 'middle', date: '2026-11-22' },
      { site: 'Range Lake (behind Shell)', lakeId: 'yk:range', inches: 8, distance: 250, date: '2026-11-29' },
      { site: 'Range Lake (by Parker Field)', lakeId: 'yk:range', inches: 6.5, distance: 'middle', date: '2026-11-29' },
      { site: 'Rat Lake', lakeId: 'yk:rat', inches: 6, distance: 'middle', date: '2026-11-22' },
    ],
  ),
  T(
    '2026-12-06',
    'https://cabinradio.ca/325245/news/yellowknife/final-yellowknife-lakes-reach-six-inch-thickness-in-tests/',
    '2026-12-07T05:45:00-06:00',
    '20261208142329',
    '2026/12/Screenshot-2026-12-06-at-8.35.12-PM.png',
    [
      { site: '34 Morrison Dr. (Back Bay)', lakeId: 'yk:back-bay', inches: 7, distance: 150, date: '2026-11-29' },
      { site: 'Wardair Dock (Back Bay)', lakeId: 'yk:back-bay', inches: 7, distance: 180, date: '2026-11-29' },
      { site: 'Dettah Ice Road (School Draw)', lakeId: 'yk:yellowknife-bay', inches: 6, distance: 400, date: '2026-11-22' },
      { site: 'Niven Lake', lakeId: 'yk:niven', inches: 6, distance: 'middle', date: '2026-11-22' },
      { site: 'Yellowknife Bay (Boat Launch)', lakeId: 'yk:yellowknife-bay', inches: 8, distance: 210, date: '2026-11-29' },
      { site: 'Yellowknife Bay (by Air Tindi)', lakeId: 'yk:yellowknife-bay', inches: 8.5, distance: 180, date: '2026-11-29' },
      { site: 'Yellowknife Bay (Gov Dock)', lakeId: 'yk:yellowknife-bay', inches: 8, distance: 'middle', date: '2026-11-29' },
      { site: 'Fault Lake', lakeId: 'yk:fault', inches: 6, distance: 'middle', date: '2026-11-29' },
      { site: 'Long Lake (Float Plane Launch)', lakeId: 'yk:long', inches: 7.5, distance: 210, date: '2026-11-29' },
      { site: 'Long Lake (Boat Launch)', lakeId: 'yk:long', inches: 7, distance: 270, date: '2026-11-29' },
      { site: 'Stock Lake (Jackfish) bottom of sliding hill', lakeId: 'yk:jackfish', inches: 6, distance: 150, date: '2026-12-06', note: 'Poor white ice' },
      { site: 'Frame Lake (by Cityhall)', lakeId: 'yk:frame', inches: 7, distance: 250, date: '2026-11-29' },
      { site: 'Frame Lake (by Co-op)', lakeId: 'yk:frame', inches: 6.5, distance: 200, date: '2026-11-29', note: 'overflow and Poor White Ice, written between this row and the next' },
      { site: 'Kam Lake (by City Garage)', lakeId: 'yk:kam', inches: 7.5, distance: 300, date: '2026-12-06', note: 'overflow and Poor White Ice, written between this row and the one above' },
      { site: 'Kam Lake (off of Curry Drive)', lakeId: 'yk:kam', inches: 8, distance: 300, date: '2026-11-29' },
      { site: 'Grace Lake (Off 180 Kam Lake Rd.)', lakeId: 'yk:grace', inches: 10.5, distance: 400, date: '2026-12-06', note: 'Poor White Ice' },
      { site: 'Grace Lake (209 Grace Lake blvd)', lakeId: 'yk:grace', inches: 10.5, distance: 'middle', date: '2026-12-06', note: 'Poor white Ice' },
      { site: 'Lake behind Kasteel Drive', lakeId: null, inches: 6, distance: 'middle', date: '2026-11-22' },
      { site: 'Range Lake (behind Shell)', lakeId: 'yk:range', inches: 8, distance: 250, date: '2026-11-29' },
      { site: 'Range Lake (by Parker Field)', lakeId: 'yk:range', inches: 6.5, distance: 'middle', date: '2026-11-29' },
      { site: 'Rat Lake', lakeId: 'yk:rat', inches: 6, distance: 'middle', date: '2026-11-22' },
    ],
  ),
];

/** The association's own line: six inches "either in the middle or at distances over 100 metres from shore". */
export const SHORE_M = 100;
/** The tables give thickness to half an inch. */
export const STEP_CM = INCH_CM / 2;

const isOpen = (r: GssaReading) => r.note === OPEN || r.note === OPEN_FAR;
const where = (r: GssaReading) => (r.distance === 'middle' ? 'middle' : `${r.distance} m from shore`);
const inch = (n: number) => `${n} in`;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** One reading per site and day, from the first table that has it; a later table that repeats it must give the same reading. */
export function uniqueReadings(tables: GssaTable[]): { reading: GssaReading; table: GssaTable }[] {
  const seen = new Map<string, { reading: GssaReading; table: GssaTable }>();
  const problems: string[] = [];
  for (const table of tables) {
    for (const r of table.readings) {
      const key = `${r.site}|${r.date}`;
      const prev = seen.get(key);
      if (!prev) seen.set(key, { reading: r, table });
      else if (prev.reading.inches !== r.inches || prev.reading.distance !== r.distance)
        problems.push(`${r.site} on ${r.date}: ${prev.reading.inches} in at ${prev.reading.distance} vs ${r.inches} in at ${r.distance}`);
    }
  }
  if (problems.length) throw new Error(`GSSA tables disagree:\n${problems.join('\n')}`);
  return [...seen.values()];
}

/**
 * Hand rows for the live check, one per lake, kind and day:
 * - thickness: the mean of the sites read that day at the middle or at least
 *   SHORE_M from shore; sites nearer the shore make a row of their own that is
 *   listed, not scored, since the model's band is for the lake away from shore;
 * - open: a day the table writes "open water" beside a site of the lake.
 * Readings with no lake (the lake behind Kasteel Drive) are left out.
 */
export function gssaRows(tables: GssaTable[], lakes: ReadonlyMap<string, LakeRef>, retrieved: string): HandRow[] {
  const groups = new Map<string, { lake: LakeRef; kind: 'thickness' | 'open'; date: string; near: boolean; items: { reading: GssaReading; table: GssaTable }[] }>();
  for (const item of uniqueReadings(tables)) {
    const r = item.reading;
    if (!r.lakeId) continue;
    const lake = lakes.get(r.lakeId);
    if (!lake) throw new Error(`no lake ${r.lakeId} for GSSA site ${r.site}`);
    const open = isOpen(r);
    const near = !open && r.distance !== 'middle' && r.distance < SHORE_M;
    const key = `${r.lakeId}|${open ? 'open' : 'thickness'}|${r.date}|${near ? 'near' : 'far'}`;
    const g = groups.get(key) ?? { lake, kind: open ? ('open' as const) : ('thickness' as const), date: r.date, near, items: [] };
    g.items.push(item);
    groups.set(key, g);
  }
  // A lake and day with both kinds of thickness row keeps the scored one; the near-shore readings go into its note.
  const rows: HandRow[] = [];
  const keys = [...groups.keys()].sort();
  for (const key of keys) {
    const g = groups.get(key)!;
    const twin = g.near ? groups.get(key.replace(/\|near$/, '|far')) : undefined;
    if (twin) continue;
    const firstTable = g.items.map((i) => i.table).sort((a, b) => a.published.localeCompare(b.published))[0];
    const later = tables.filter((t) => t.published > firstTable.published && g.items.every(({ reading: r }) => t.readings.some((x) => x.site === r.site && x.date === r.date)));
    const nearOfFar = g.near ? [] : (groups.get(key.replace(/\|far$/, '|near'))?.items ?? []);
    const sites = g.items.map(({ reading: r }) => `${r.site}: ${inch(r.inches)}, ${where(r)}${r.note ? ` (${r.note})` : ''}`);
    const nearText = nearOfFar.length
      ? ` Not in the mean, under ${SHORE_M} m from shore: ${nearOfFar.map(({ reading: r }) => `${r.site}: ${inch(r.inches)}, ${where(r)}`).join('; ')}.`
      : '';
    const repeated = later.length ? ` The table of ${later.map((t) => t.published).join(' and ')} repeats ${g.items.length === 1 ? 'it' : 'them'}.` : '';
    const tablesText = `Table sent out ${firstTable.published}, image ${firstTable.imageUrl}, archived article ${firstTable.archiveUrl}.${repeated}`;
    const base = {
      lake: g.lake,
      date: g.date,
      sourceName: `${GSSA_SOURCE} (published by Cabin Radio)`,
      sourceUrl: firstTable.articleUrl,
      retrieved,
    };
    if (g.kind === 'open') {
      rows.push({
        ...base,
        kind: 'open',
        note: `${tablesText} The table writes open water beside ${sites.length === 1 ? 'this site' : 'these sites'}: ${sites.join('; ')}.`,
      });
      continue;
    }
    const inches = g.items.map((i) => i.reading.inches);
    const mean = inches.reduce((a, b) => a + b, 0) / inches.length;
    rows.push({
      ...base,
      kind: 'thickness',
      iceCm: round2(mean * INCH_CM),
      ...(g.near ? { unscored: `measured under ${SHORE_M} m from shore; the association reports six inches "in the middle or at distances over 100 metres from shore", and the model's band is for the lake away from shore` } : {}),
      note: `${tablesText} ${g.items.length === 1 ? 'Site' : `Mean of ${g.items.length} sites, ${round2(mean)} in`}: ${sites.join('; ')}.${nearText} Readings are given to half an inch (${round2(STEP_CM)} cm).`,
    });
  }
  return rows;
}

export const CITY_URL = 'https://www.yellowknife.ca/ice-safety-information';

/** Why the city page's rows (dated with its "as of" day) are listed and not scored. */
export const CITY_UNSCORED =
  'the city page dates every reading with its "as of" day (7 Dec 2026), not the day the site was measured; the same readings are scored on the day the Great Slave Snowmobile Association measured them';

/**
 * The hand file with the GSSA rows put in afresh (any earlier GSSA rows are
 * dropped) and every city row for the same lakes marked unscored. Rows of
 * other sources are kept as they are, in their order.
 */
export function withGssaRows(file: { about?: string; observations: HandRow[] }, rows: HandRow[]): { about?: string; observations: HandRow[] } {
  const lakes = new Set(rows.map((r) => r.lake?.id ?? r.lakeId));
  const kept = file.observations
    .filter((r) => !r.sourceName.startsWith(GSSA_SOURCE))
    .map((r) => (r.sourceUrl === CITY_URL && lakes.has(r.lake?.id ?? r.lakeId) ? { ...r, unscored: CITY_UNSCORED } : r));
  return { ...file, observations: [...kept, ...rows] };
}
