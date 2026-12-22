// ECCC Ice Thickness Program (Canadian Ice Service): ice thickness and snow depth on the
// ice, measured about once a week from freeze-up to break-up at the same spot each year.
// Licence: Open Government Licence - Canada.
//   https://open.canada.ca/data/en/dataset/054cb024-e0bc-43ae-90c7-d9e23517ab8e (1947-2002)
//   https://open.canada.ca/data/en/dataset/8b624b7b-2e8f-436b-b9bd-f31c2e6613cf (2002-2016)
// ECCC ships the readings as XLS. scripts/backtest/data/eccc-itp-convert.py cut them once
// into scripts/backtest/data/eccc-itp-lakes.csv, lake stations only. Station points come
// from ECCC's two KML files, downloaded here (and kept in the download cache).
// Lake ids are eccc-itp:<station>, except where two stations share a lake (Great Slave
// Lake, Lake Huron): those share one id, so a split by lake id keeps them on one side.
// The Great Lakes shore stations are left out by default (groups); see ItpGroup.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { depthClassFor } from '../../../src/core/lake/depth';
import { parseCsv } from '../csv';
import type { LakeRef, RecordSet, ThicknessRecord } from '../types';
import type { Downloader } from './http';

export const ECCC_ITP_LICENCE = 'Open Government Licence - Canada, source: Environment and Climate Change Canada';

const ITP_FILE = 'https://data-donnees.az.ec.gc.ca/api/file?path=';
const ITP_DIR = '/ice/products/ice-thickness-program-collection/';
export const ECCC_ITP_KML = {
  '1947-2002': `${ITP_FILE}${encodeURIComponent(`${ITP_DIR}ice-thickness-program-collection-1947-2002/Originalicethickness.kml`)}`,
  '2002': `${ITP_FILE}${encodeURIComponent(`${ITP_DIR}ice-thickness-program-collection-2002/Icethickness.kml`)}`,
} as const;
export type ItpKml = keyof typeof ECCC_ITP_KML;

export const ECCC_ITP_CSV = fileURLToPath(new URL('../data/eccc-itp-lakes.csv', import.meta.url));

/**
 * Seasons kept by default: winters starting 1979 to 2025, the same window as SMHI.
 * Most lake series here end between 1989 and 2000, so the baseline window (2014 on)
 * would keep only Yellowknife and Baker Lake.
 */
export const ECCC_ITP_WINDOW = { firstSeason: 1979, lastSeason: 2025 } as const;
export interface ItpWindow {
  firstSeason: number;
  lastSeason: number;
}

/**
 * - inland: weekly readings on a lake away from the Great Lakes.
 * - great-lakes: weekly readings on a Great Lakes shore. The spot may be in a bay or a
 *   port; ECCC does not say. A bay or port freezes earlier and thicker than the open lake,
 *   and the whole lake's area would class it as an open large lake, so this group is left
 *   out by default; pass it in `groups` to include it.
 * - ontario-survey: one reading a year, about 20 February, 1977 to 1989. ECCC's thickness
 *   page lists Trent University and Queen's University among the data's contributors.
 */
export type ItpGroup = 'inland' | 'great-lakes' | 'ontario-survey';
export const ECCC_ITP_DEFAULT_GROUPS: readonly ItpGroup[] = ['inland', 'ontario-survey'];

/** Where a station's point comes from. */
export type ItpPoint =
  | { kml: ItpKml; name: string }
  | { wikidata: string; lat: number; lon: number; why: string };

export interface ItpLake {
  /** Station name as ECCC writes it. */
  station: string;
  lake: string;
  /**
   * named: the station is named after the lake. inferred: the station is named after a
   * town, and the lake is the one the town stands on; ECCC does not name the water body.
   * cited: a published study names the water body (see `cited`).
   */
  water: 'named' | 'inferred' | 'cited';
  /** For water 'cited': the study and what it says. */
  cited?: string;
  areaKm2: number;
  /** Wikidata item or OpenStreetMap object the area was read from on 22 Dec 2026. */
  areaSource: string;
  region: string;
  group: ItpGroup;
  point: ItpPoint;
  /** What is uncertain about this station, if anything. */
  doubt?: string;
  /** Stations on the same lake share this; it becomes the lake id. Defaults to the station id. */
  lakeKey?: string;
}

const kml = (name: string, file: ItpKml = '1947-2002'): ItpPoint => ({ kml: file, name });

/**
 * The lake stations in the CSV. Every area was read on 22 Dec 2026: Wikidata items by
 * their area statement; OpenStreetMap objects by the area of their outline (Nominatim
 * polygon, spherical area). Where both exist they agree within 6% (Balsam, Rice, Jack).
 */
export const ECCC_ITP_LAKES: Record<string, ItpLake> = {
  WTL: { station: 'BIG TROUT LAKE WTL', lake: 'Big Trout Lake', water: 'named', areaKm2: 645.6, areaSource: 'Wikidata Q859461', region: 'Ontario', group: 'inland', point: kml('Big Trout Lake') },
  YBK: { station: 'BAKER LAKE YBK', lake: 'Baker Lake', water: 'named', areaKm2: 1887, areaSource: 'Wikidata Q1391737', region: 'Nunavut', group: 'inland', point: kml('Baker Lake', '2002') },
  YBT: { station: 'BROCHET YBT', lake: 'Reindeer Lake', water: 'inferred', areaKm2: 6500, areaSource: 'Wikidata Q1134446', region: 'Manitoba', group: 'inland', point: kml('Brochet') },
  WFN: { station: 'CREE LAKE WFN', lake: 'Cree Lake', water: 'named', areaKm2: 1228, areaSource: 'Wikidata Q945023', region: 'Saskatchewan', group: 'inland', point: kml('Cree Lake') },
  YEI: { station: 'ENNADAI LAKE YEI', lake: 'Ennadai Lake', water: 'named', areaKm2: 669, areaSource: 'Wikidata Q693761', region: 'Nunavut', group: 'inland', point: kml('Ennadai Lake') },
  YPY: { station: 'FORT CHIPEWYAN YPY', lake: 'Lake Athabasca', water: 'inferred', areaKm2: 7850, areaSource: 'Wikidata Q272463', region: 'Alberta', group: 'inland', point: kml('Fort Chipewyan') },
  YFL: {
    station: 'FORT RELIANCE YFL', lake: 'Great Slave Lake', water: 'inferred', areaKm2: 27209, areaSource: 'Wikidata Q5539', region: 'Northwest Territories', group: 'inland', point: kml('Fort Reliance'), lakeKey: 'great-slave-lake',
    doubt: 'Ménard et al. (2002, https://doi.org/10.1002/hyp.1230) name the Fort Reliance site Charlton Bay (1977-90), a bay of the East Arm; the area is still the whole lake.',
  },
  YZF: {
    station: 'YELLOWKNIFE YZF', lake: 'Back Bay (Great Slave Lake)', water: 'cited', areaKm2: 1.46, areaSource: 'OpenStreetMap relation 13105340 (Back Bay)', region: 'Northwest Territories', group: 'inland', lakeKey: 'great-slave-lake',
    point: kml('Yellowknife', '2002'),
    cited:
      'Back Bay near Yellowknife: Ménard et al. (2002, https://doi.org/10.1002/hyp.1230) for 1960-91; Kang (2012, University of Waterloo PhD thesis) for the Canadian Ice Service readings of 1958-2010',
    doubt: 'The KML point is the airport, 4.9 km west of the centre of the bay; it is kept for the weather. No source read names the site for 2011 to 2016. Back Bay is scored by its own outline, not the whole lake, because a sheltered bay freezes weeks before the open lake.',
  },
  YGM: { station: 'GIMLI YGM', lake: 'Lake Winnipeg', water: 'inferred', areaKm2: 24400, areaSource: 'Wikidata Q3272', region: 'Manitoba', group: 'inland', point: kml('Gimli') },
  YIV: { station: 'ISLAND LAKE YIV', lake: 'Island Lake', water: 'named', areaKm2: 1043, areaSource: 'Wikidata Q179505', region: 'Manitoba', group: 'inland', point: kml('Island Lake') },
  WLH: { station: 'LANSDOWNS HOUSE WLH', lake: 'Attawapiskat Lake', water: 'inferred', areaKm2: 281, areaSource: 'Wikidata Q4818149', region: 'Ontario', group: 'inland', point: kml('Lansdowne House') },
  YNI: { station: 'NITCHEQUON YNI', lake: 'Lac Nichicun', water: 'inferred', areaKm2: 272, areaSource: 'Wikidata Q15824976', region: 'Quebec', group: 'inland', point: kml('Nitchequon') },
  WIQ: { station: 'PRIMROSE LAKE WIQ', lake: 'Primrose Lake', water: 'named', areaKm2: 444, areaSource: 'Wikidata Q1753924', region: 'Saskatchewan', group: 'inland', point: kml('Primrose Lake') },
  WOH: { station: 'SAINTE AGATHE DES MONTS WOH', lake: 'Lac des Sables', water: 'inferred', areaKm2: 2.91, areaSource: 'OpenStreetMap relation 899968', region: 'Quebec', group: 'inland', point: kml('Sainte Agathe des Monts') },
  YKL: {
    station: 'SCHEFFERVILLE YKL', lake: 'Lac Knob', water: 'inferred', areaKm2: 1.84, areaSource: 'OpenStreetMap relation 21407484', region: 'Quebec', group: 'inland', point: kml('Schefferville'),
    doubt: 'Schefferville stands between Lac Knob and other lakes; Lac Knob is assumed.',
  },
  YQT: {
    station: 'THUNDER BAY YQT', lake: 'Lake Superior', water: 'inferred', areaKm2: 82350, areaSource: 'Wikidata Q1066', region: 'Ontario', group: 'great-lakes',
    point: { wikidata: 'Q34116', lat: 48.3822, lon: -89.2461, why: 'Thunder Bay is missing from the KML, which stops at "Stony Lake"; the point is the city of Thunder Bay on Wikidata' },
  },
  YQA: { station: 'MIDLAND YQA', lake: 'Lake Huron', water: 'inferred', areaKm2: 59600, areaSource: 'Wikidata Q1383', region: 'Ontario', group: 'great-lakes', point: kml('Midland'), lakeKey: 'lake-huron' },
  YGK: { station: 'KINGSTON YGK', lake: 'Lake Ontario', water: 'inferred', areaKm2: 18529, areaSource: 'Wikidata Q1062', region: 'Ontario', group: 'great-lakes', point: kml('Kingston') },
  YZE: { station: 'SOUTH BAYMOUTH YZE', lake: 'Lake Huron', water: 'inferred', areaKm2: 59600, areaSource: 'Wikidata Q1383', region: 'Ontario', group: 'great-lakes', point: kml('South Baymouth'), lakeKey: 'lake-huron' },
  T01: { station: 'KENNISIS LAKE T01', lake: 'Kennisis Lake', water: 'named', areaKm2: 14.23, areaSource: 'OpenStreetMap relation 905201', region: 'Ontario', group: 'ontario-survey', point: kml('Kennisis Lake') },
  T02: {
    station: 'HALLS LAKE T02', lake: 'Halls Lake', water: 'named', areaKm2: 5.48, areaSource: 'OpenStreetMap way 58578601', region: 'Ontario', group: 'ontario-survey', point: kml('Halls Beach'),
    doubt: 'The KML names this point "Halls Beach"; it lies 1.6 km from Halls Lake on Wikidata (Q22590933).',
  },
  T03: {
    station: 'GULL LAKE T03', lake: 'Gull Lake', water: 'named', areaKm2: 0.194, areaSource: 'OpenStreetMap way 74450446', region: 'Ontario', group: 'ontario-survey', point: kml('Gull Lake'),
    doubt: 'The KML point is on a 0.19 km² Gull Lake near Kingston; Ontario has larger lakes of that name.',
  },
  T04: { station: 'KASHAGAWIGAMOG LAKE T04', lake: 'Kashagawigamog Lake', water: 'named', areaKm2: 5.4, areaSource: 'OpenStreetMap relation 3687886', region: 'Ontario', group: 'ontario-survey', point: kml('Kashagawigamog Lake') },
  T05: { station: 'GOODERHAM LAKE T05', lake: 'Gooderham Lake', water: 'named', areaKm2: 0.878, areaSource: 'OpenStreetMap relation 897801', region: 'Ontario', group: 'ontario-survey', point: kml('Gooderham Lake') },
  T07: { station: 'BALSAM LAKE T07', lake: 'Balsam Lake', water: 'named', areaKm2: 47.69, areaSource: 'Wikidata Q805520', region: 'Ontario', group: 'ontario-survey', point: kml('Balsam Lake') },
  T08: { station: 'LAKE SCUGUG T08', lake: 'Lake Scugog', water: 'named', areaKm2: 66.5, areaSource: 'OpenStreetMap relation 6518392', region: 'Ontario', group: 'ontario-survey', point: kml('Lake Scugog') },
  T09: {
    station: 'STURGEON LAKE T09', lake: 'Sturgeon Lake', water: 'named', areaKm2: 46.1, areaSource: 'OpenStreetMap relation 6518399', region: 'Ontario', group: 'ontario-survey',
    point: { wikidata: 'Q2359268', lat: 44.4667, lon: -78.7167, why: 'missing from the KML, which stops at "Stony Lake"; the point is the lake on Wikidata' },
  },
  T10: {
    station: 'PIGEON LAKE T10', lake: 'Pigeon Lake', water: 'named', areaKm2: 53.44, areaSource: 'Wikidata Q1493797', region: 'Ontario', group: 'ontario-survey',
    point: { wikidata: 'Q1493797', lat: 44.4717, lon: -78.495, why: 'missing from the KML; the point is the lake on Wikidata' },
  },
  T11: { station: 'BUCKHORN LAKE T11', lake: 'Buckhorn Lake', water: 'named', areaKm2: 32.9, areaSource: 'OpenStreetMap relation 6454545', region: 'Ontario', group: 'ontario-survey', point: kml('Buckhorn Lake') },
  T14: { station: 'STONY LAKE T14', lake: 'Stony Lake', water: 'named', areaKm2: 27.35, areaSource: 'Wikidata Q2351689', region: 'Ontario', group: 'ontario-survey', point: kml('Stony Lake') },
  T15: { station: 'EELS LAKE T15', lake: 'Eels Lake', water: 'named', areaKm2: 9.41, areaSource: 'OpenStreetMap relation 897815', region: 'Ontario', group: 'ontario-survey', point: kml('Eels Lake') },
  T16: { station: 'JACK LAKE T16', lake: 'Jack Lake', water: 'named', areaKm2: 13.44, areaSource: 'Wikidata Q6113566', region: 'Ontario', group: 'ontario-survey', point: kml('Jack Lake') },
  T17: { station: 'ANSTRUTHER LAKE T17', lake: 'Anstruther Lake', water: 'named', areaKm2: 6.46, areaSource: 'OpenStreetMap relation 6535440', region: 'Ontario', group: 'ontario-survey', point: kml('Anstruther Lake') },
  T20: { station: 'RICE LAKE T20', lake: 'Rice Lake', water: 'named', areaKm2: 91.56, areaSource: 'Wikidata Q1548883', region: 'Ontario', group: 'ontario-survey', point: kml('Rice Lake') },
  T22: { station: 'CANAL LAKE T22', lake: 'Canal Lake', water: 'named', areaKm2: 9.32, areaSource: 'OpenStreetMap relation 572724', region: 'Ontario', group: 'ontario-survey', point: kml('Canal Lake') },
  T25: { station: 'LAKE COUCHICHING T25', lake: 'Lake Couchiching', water: 'named', areaKm2: 44.8, areaSource: 'OpenStreetMap relation 9984806', region: 'Ontario', group: 'ontario-survey', point: kml('Lake Couchiching') },
  T26: { station: 'SPARROW LAKE T26', lake: 'Sparrow Lake', water: 'named', areaKm2: 14.9, areaSource: 'OpenStreetMap relation 721525', region: 'Ontario', group: 'ontario-survey', point: kml('Sparrow Lake') },
  T27: { station: 'SIX MILE LAKE T27', lake: 'Six Mile Lake', water: 'named', areaKm2: 14.21, areaSource: 'OpenStreetMap relation 917802', region: 'Ontario', group: 'ontario-survey', point: kml('Six Mile Lake') },
  T28: { station: 'GLOUCESTER POOL T28', lake: 'Gloucester Pool', water: 'named', areaKm2: 12.28, areaSource: 'Wikidata Q5572073', region: 'Ontario', group: 'ontario-survey', point: kml('Gloucester Pool') },
};

// ---------- KML ----------

export interface KmlPlace {
  name: string;
  lat: number;
  lon: number;
}

const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Placemarks with a name and a point. ECCC's KML has no station ids, only names. */
export function parseKml(text: string): KmlPlace[] {
  const out: KmlPlace[] = [];
  for (const m of text.matchAll(/<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/g)) {
    const name = /<name>([\s\S]*?)<\/name>/.exec(m[1])?.[1];
    const coords = /<coordinates>\s*([^<]+?)\s*<\/coordinates>/.exec(m[1])?.[1];
    if (!name || !coords) continue;
    const [lon, lat] = coords.split(',').map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    out.push({ name: unescapeXml(name.replace(/^<!\[CDATA\[|\]\]>$/g, '').trim()), lat, lon });
  }
  return out;
}

const fold = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** A station's point and where it came from, or null when the named placemark is missing. */
export function stationPoint(
  lake: Pick<ItpLake, 'point'>,
  places: Record<ItpKml, KmlPlace[]>,
): { lat: number; lon: number; from: string } | null {
  const p = lake.point;
  if ('wikidata' in p) return { lat: p.lat, lon: p.lon, from: `Wikidata ${p.wikidata} (${p.why})` };
  const hits = places[p.kml].filter((x) => fold(x.name) === fold(p.name));
  if (hits.length === 0) return null;
  return { lat: hits[0].lat, lon: hits[0].lon, from: `ECCC KML ${p.kml} placemark "${hits[0].name}"` };
}

// ---------- CSV ----------

export interface ItpRow {
  line: number;
  station: string;
  date: string;
  /** cm; null when the cell is empty. */
  iceCm: number | null;
  snowCm: number | null;
  /** 0 visual, 1 auger, 2 hot wire, 3 other (ECCC's codes); null when not recorded (most rows before 1982). */
  method: number | null;
  file: string;
}

const cellNum = (s: string | undefined) => {
  const t = (s ?? '').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

/** Rows of eccc-itp-lakes.csv. Rows without a station or an ISO date are returned in `bad`. */
export function parseItpCsv(text: string): { rows: ItpRow[]; bad: { line: number; reason: string }[] } {
  const rows: ItpRow[] = [];
  const bad: { line: number; reason: string }[] = [];
  for (const { line, row } of parseCsv(text).rows) {
    const station = (row.station ?? '').trim();
    const date = (row.date ?? '').trim();
    if (!station || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      bad.push({ line, reason: 'row without a station or a date' });
      continue;
    }
    rows.push({
      line,
      station,
      date,
      iceCm: cellNum(row.ice_cm),
      snowCm: cellNum(row.snow_cm),
      method: cellNum(row.method),
      file: (row.file ?? '').trim(),
    });
  }
  return { rows, bad };
}

// ---------- records ----------

/** Start year of the season a date belongs to: September starts a season. */
export function seasonStart(date: string): number {
  const y = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= 9 ? y : y - 1;
}

export interface EcccItpRaw {
  csv: string;
  kml: Record<ItpKml, string>;
}

export interface EcccItpOptions {
  window?: ItpWindow;
  /** Groups to keep. Default: inland and ontario-survey; great-lakes only when named here. */
  groups?: ItpGroup[];
  /** Keep readings of 0 cm. */
  keepZero?: boolean;
  /** Keep readings ECCC marks as judged by eye (method 0). */
  keepVisual?: boolean;
  /** Keep a reading only if it is at least this many days after the last kept one at that station. */
  minGapDays?: number;
  /** Readings above this are dropped as typing errors, cm. */
  maxCm?: number;
  keepStation?: (id: string) => boolean;
  source?: string;
}

/** A kept reading with what ThicknessRecord has no room for. */
export interface EcccItpReading {
  record: ThicknessRecord;
  station: string;
  /** Snow on the ice at the hole, cm; null when not recorded. */
  snowCm: number | null;
  method: number | null;
}

export interface EcccItpRecordSet extends RecordSet {
  /** One per thickness record, same order. */
  readings: EcccItpReading[];
}

export function ecccItpLakeRef(id: string, lake: ItpLake, at: { lat: number; lon: number; from: string }): LakeRef {
  return {
    id: `eccc-itp:${lake.lakeKey ?? id}`,
    name: lake.lake,
    center: { lat: at.lat, lon: at.lon },
    depthClass: depthClassFor(lake.areaKm2),
    areaKm2: lake.areaKm2,
    region: lake.region,
    note:
      `ECCC Ice Thickness Program station ${id} "${lake.station}"; point from ${at.from}; ` +
      `area ${lake.areaKm2} km² from ${lake.areaSource}; lake ${lake.water === 'named' ? 'named by the station' : lake.water === 'cited' ? `named in a study (${lake.cited ?? 'no citation'})` : 'inferred from the town'}` +
      (lake.doubt ? `; ${lake.doubt}` : ''),
  };
}

const DAY_MS = 86_400_000;
const gapDays = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);

/** Thickness readings with snow depth from the converted CSV and the KML points. Pure. */
export function ecccItpRecords(raw: EcccItpRaw, opts: EcccItpOptions = {}): EcccItpRecordSet {
  const source = opts.source ?? 'ECCC Ice Thickness Program';
  const w = opts.window ?? ECCC_ITP_WINDOW;
  const groups = new Set<ItpGroup>(opts.groups ?? ECCC_ITP_DEFAULT_GROUPS);
  const minGap = opts.minGapDays ?? 5;
  const maxCm = opts.maxCm ?? 300;
  const out: EcccItpRecordSet = { thickness: [], iceOn: [], skipped: [], readings: [] };
  const skip = (reason: string, line: number | null = null) => out.skipped.push({ source, line, reason });

  const places: Record<ItpKml, KmlPlace[]> = { '1947-2002': parseKml(raw.kml['1947-2002']), '2002': parseKml(raw.kml['2002']) };
  const csv = parseItpCsv(raw.csv);
  for (const b of csv.bad) skip(b.reason, b.line);

  const byStation = new Map<string, ItpRow[]>();
  for (const r of csv.rows) {
    const list = byStation.get(r.station);
    if (list) list.push(r);
    else byStation.set(r.station, [r]);
  }

  for (const [id, rows] of [...byStation].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const lake = ECCC_ITP_LAKES[id];
    if (!lake) {
      skip(`station ${id}: not in the lake station table`);
      continue;
    }
    if (!groups.has(lake.group) || (opts.keepStation && !opts.keepStation(id))) continue;
    const at = stationPoint(lake, places);
    if (!at) {
      skip(`station ${id}: no KML placemark named "${'kml' in lake.point ? lake.point.name : ''}"`);
      continue;
    }
    const ref = ecccItpLakeRef(id, lake, at);
    let last: string | null = null;
    for (const r of rows.sort((a, b) => (a.date < b.date ? -1 : 1))) {
      const start = seasonStart(r.date);
      if (start < w.firstSeason || start > w.lastSeason) continue;
      const cm = r.iceCm;
      if (cm === null || Number.isNaN(cm)) {
        skip('no ice thickness in the row', r.line);
        continue;
      }
      if (cm < 0 || cm > maxCm) {
        skip(cm < 0 ? 'negative thickness' : `thickness over ${maxCm} cm`, r.line);
        continue;
      }
      if (cm === 0 && !opts.keepZero) {
        skip('reading of 0 cm', r.line);
        continue;
      }
      if (r.method === 0 && !opts.keepVisual) {
        skip('thickness judged by eye (method 0), not drilled', r.line);
        continue;
      }
      if (last !== null && gapDays(last, r.date) < minGap) {
        skip(`within ${minGap} days of the previous kept reading`, r.line);
        continue;
      }
      last = r.date;
      const record: ThicknessRecord = { lake: ref, date: r.date, iceCm: cm, source };
      const snow = r.snowCm === null || Number.isNaN(r.snowCm) || r.snowCm < 0 ? null : r.snowCm;
      out.thickness.push(record);
      out.readings.push({ record, station: id, snowCm: snow, method: r.method === null || Number.isNaN(r.method) ? null : r.method });
    }
  }
  return out;
}

// ---------- load ----------

/** Reads the tracked CSV and downloads (or reads from the cache) the two KML files. */
export async function fetchEcccItp(dl: Downloader, opts: { csvPath?: string } = {}): Promise<EcccItpRaw> {
  const csv = await readFile(opts.csvPath ?? ECCC_ITP_CSV, 'utf8');
  const kml = {
    '1947-2002': await dl.text(ECCC_ITP_KML['1947-2002'], { accept: 'application/vnd.google-earth.kml+xml' }),
    '2002': await dl.text(ECCC_ITP_KML['2002'], { accept: 'application/vnd.google-earth.kml+xml' }),
  };
  return { csv, kml };
}
