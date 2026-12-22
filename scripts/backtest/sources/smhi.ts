// SMHI (Swedish Meteorological and Hydrological Institute) lake ice: total ice
// thickness (parameter 7, Istjocklek, 45 stations) and freeze-up dates (parameter 5,
// Isläggning, 751 stations). Keyless REST API, one semicolon CSV per station.
// Licence: Creative Commons Erkännande 4.0 SE (CC BY 4.0); credit SMHI as the source.
//   https://www.smhi.se/data/om-smhis-data/villkor-for-anvandning
//   https://opendata-download-hydroobs.smhi.se/api/version/1.0/parameter/7.json
//   https://opendata-download-hydroobs.smhi.se/api/version/1.0/parameter/7/station/70446/period/corrected-archive/data.csv
// SMHI's station files give no lake area, so the area comes from Wikidata (CC0). The
// station's lake is the Wikidata lake with the same name nearest the station.
// Lake ids are smhi:<Wikidata QID>, one per lake, so stations on the same lake (Mälaren
// has 7) share an id and a split by lake id keeps them on one side. The station stays in
// the center and the note. Stations on a named part of a lake ("VÄNERN Vänersborgsviken")
// are left out by default: a bay freezes before the open lake, and the whole lake's area
// would class it as a large lake.
import { depthClassFor } from '../../../src/core/lake/depth';
import { parseCsv } from '../csv';
import type { LatLon } from '../../../src/core/types';
import type { IceOnRecord, LakeRef, RecordSet, Skipped, ThicknessRecord } from '../types';
import type { Downloader } from './http';

export const SMHI_HYDRO = 'https://opendata-download-hydroobs.smhi.se/api/version/1.0';
export const SMHI_PARAM = { thickness: 7, freezeUp: 5 } as const;
export type SmhiParam = (typeof SMHI_PARAM)[keyof typeof SMHI_PARAM];
export const SMHI_LICENCE = 'CC BY 4.0 (Creative Commons Erkännande 4.0 SE), source: SMHI';

/**
 * Seasons this loader keeps by default: winters starting 1979 to 2025. Most SMHI
 * thickness series run 1956 to 2012, so the baseline window (2014 on) would keep
 * almost nothing. 1979 is where reanalysis weather starts to use satellite data;
 * older winters are left out because the weather that drives the model is weaker there.
 */
export const SMHI_WINDOW = { firstSeason: 1979, lastSeason: 2025 } as const;
export interface SmhiWindow {
  firstSeason: number;
  lastSeason: number;
}

export const stationListUrl = (param: SmhiParam) => `${SMHI_HYDRO}/parameter/${param}.json`;
export const stationCsvUrl = (param: SmhiParam, id: number) =>
  `${SMHI_HYDRO}/parameter/${param}/station/${id}/period/corrected-archive/data.csv`;

// ---------- station lists ----------

export interface SmhiStation {
  id: number;
  name: string;
  /** The river basin SMHI files the station under; "--" when none. */
  catchment: string;
  lat: number;
  lon: number;
  /** First and last observation, YYYY-MM-DD (UTC). */
  from: string;
  to: string;
  active: boolean;
  /** "CORE" (SMHI's own network) or "ADDITIONAL" (data from a third party). */
  network: string;
}

const isoDay = (ms: unknown) => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : '');

/** The `station` list of a parameter's JSON. Stations without an id or a name are dropped. */
export function parseStationList(body: unknown): SmhiStation[] {
  const list = (body as { station?: unknown } | null)?.station;
  if (!Array.isArray(list)) return [];
  const out: SmhiStation[] = [];
  for (const s of list as Record<string, unknown>[]) {
    const id = typeof s.id === 'number' ? s.id : Number(s.key);
    const name = typeof s.name === 'string' ? s.name.trim() : '';
    if (!Number.isInteger(id) || !name) continue;
    out.push({
      id,
      name,
      catchment: typeof s.catchmentName === 'string' ? s.catchmentName.trim() : '--',
      lat: Number(s.latitude),
      lon: Number(s.longitude),
      from: isoDay(s.from),
      to: isoDay(s.to),
      active: s.active === true,
      network: typeof s.measuringStations === 'string' ? s.measuringStations : '',
    });
  }
  return out;
}

/** SMHI lists some border stations at 0°N 0°E: no usable position. */
export const hasPosition = (s: Pick<SmhiStation, 'lat' | 'lon'>) =>
  Number.isFinite(s.lat) && Number.isFinite(s.lon) && !(s.lat === 0 && s.lon === 0) && Math.abs(s.lat) <= 90;

// ---------- station CSV ----------

export interface SmhiRow {
  /** 1-based line in the file. */
  line: number;
  /** Thickness: the measurement day. Freeze-up: the freeze-up day. YYYY-MM-DD. */
  date: string;
  /** Thickness in cm; null for freeze-up rows. */
  value: number | null;
  /** Freeze-up rows only: SMHI's season label, such as "1909-1910". */
  season: string | null;
  /** G checked, Y roughly checked, O not checked (SMHI's codes). */
  quality: string;
}

export interface SmhiCsv {
  stationId: number | null;
  stationName: string | null;
  param: 'thickness' | 'freezeUp' | null;
  rows: SmhiRow[];
  /** Data lines that could not be read. */
  bad: { line: number; reason: string }[];
}

/**
 * Reads one station file. The layout: a station block, a parameter block, then a table
 * headed "Datum (svensk sommartid);Istjocklek;Kvalitet" (thickness) or
 * "Säsong;Isläggning;Kvalitet" (freeze-up). Notes in Swedish sit in extra columns
 * to the right of the first data rows and are ignored.
 */
export function parseSmhiCsv(text: string): SmhiCsv {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const out: SmhiCsv = { stationId: null, stationName: null, param: null, rows: [], bad: [] };
  const head = lines.findIndex((l) => l.startsWith('Stationsnamn;'));
  if (head >= 0 && lines[head + 1]) {
    const c = lines[head + 1].split(';');
    out.stationName = c[0]?.trim() || null;
    const id = Number(c[1]);
    out.stationId = Number.isInteger(id) ? id : null;
  }
  const table = lines.findIndex((l) => /^(Datum|Säsong)[^;]*;/.test(l));
  if (table < 0) return out;
  const freeze = lines[table].startsWith('Säsong');
  out.param = freeze ? 'freezeUp' : 'thickness';
  for (let i = table + 1; i < lines.length; i++) {
    const raw = lines[i];
    if (raw.trim() === '') break;
    const c = raw.split(';').map((x) => x.trim());
    const line = i + 1;
    // Short files: SMHI's notes run on below the last data row, with the data cells empty.
    if (c.slice(0, 3).every((x) => x === '')) continue;
    if (freeze) {
      const season = /^\d{4}-\d{4}$/.test(c[0]) ? c[0] : null;
      const date = /^\d{4}-\d{2}-\d{2}/.test(c[1] ?? '') ? c[1].slice(0, 10) : null;
      if (!season || !date) {
        out.bad.push({ line, reason: 'freeze-up row without a season or a date' });
        continue;
      }
      out.rows.push({ line, date, value: null, season, quality: c[2] ?? '' });
    } else {
      const date = /^\d{4}-\d{2}-\d{2}/.test(c[0]) ? c[0].slice(0, 10) : null;
      const v = (c[1] ?? '').replace(',', '.');
      const value = v === '' ? NaN : Number(v);
      if (!date || !Number.isFinite(value)) {
        out.bad.push({ line, reason: 'thickness row without a date or a number' });
        continue;
      }
      out.rows.push({ line, date, value, season: null, quality: c[2] ?? '' });
    }
  }
  return out;
}

// ---------- seasons ----------

/** Start year of the season a northern date belongs to: September starts a season. */
export function seasonStart(date: string): number {
  const y = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= 9 ? y : y - 1;
}

/** "2017-18" style label, the same as the other loaders use. */
export const seasonLabel = (start: number) => `${start}-${String((start + 1) % 100).padStart(2, '0')}`;

const inSeasons = (w: SmhiWindow, start: number) => start >= w.firstSeason && start <= w.lastSeason;

// ---------- lake area lookup (Wikidata) ----------

/**
 * Swedish lakes with a position and a surface area on Wikidata (CC0), one request.
 * On 22 Dec 2026: 34,425 rows. Of the area statements, 27,646 cite "imported from
 * Swedish Wikipedia" and 6,753 cite the Water Framework Directive 2016 reporting for Sweden.
 */
export const WIKIDATA_SPARQL = 'https://query.wikidata.org/sparql';
export const WIKIDATA_LAKES_QUERY = [
  'SELECT ?lake ?name ?coord ?area ?unit WHERE {',
  ' ?lake wdt:P31/wdt:P279* wd:Q23397; wdt:P17 wd:Q34; wdt:P625 ?coord;',
  '  p:P2046/psv:P2046 [wikibase:quantityAmount ?area; wikibase:quantityUnit ?unit].',
  ' ?lake rdfs:label ?name. FILTER(LANG(?name)="sv") }',
].join('\n');
export const wikidataLakesUrl = () => `${WIKIDATA_SPARQL}?query=${encodeURIComponent(WIKIDATA_LAKES_QUERY)}`;

/** Wikidata unit items to km². */
const UNIT_KM2: Record<string, number> = { Q712226: 1, Q35852: 0.01, Q25343: 1e-6 };

export interface WikidataLake {
  /** "Q1018507". */
  qid: string;
  name: string;
  lat: number;
  lon: number;
  areaKm2: number;
}

/** Rows of the SPARQL CSV reply. Rows with an unknown unit or a bad point are dropped. */
export function parseWikidataLakes(text: string): WikidataLake[] {
  const out: WikidataLake[] = [];
  for (const { row } of parseCsv(text).rows) {
    const qid = /Q\d+$/.exec(row.lake ?? '')?.[0];
    const unit = /Q\d+$/.exec(row.unit ?? '')?.[0];
    const pt = /^Point\(([-\d.eE]+) ([-\d.eE]+)\)$/.exec(row.coord ?? '');
    const k = unit ? UNIT_KM2[unit] : undefined;
    const area = Number(row.area);
    if (!qid || !pt || k === undefined || !Number.isFinite(area) || area <= 0 || !row.name) continue;
    out.push({ qid, name: row.name, lon: Number(pt[1]), lat: Number(pt[2]), areaKm2: area * k });
  }
  return out;
}

const fold = (s: string) => s.normalize('NFC').toLocaleLowerCase('sv-SE').replace(/\s+/g, ' ').trim();

/**
 * The lake name inside a station name. SMHI writes "<LAKE> <RIVER BASIN>" for many
 * stations ("ALLGUNNEN LAGAN"), and sometimes adds a part of the lake
 * ("VÄNERN Vänersborgsviken"); the basin is dropped here, the part is kept.
 */
export function lakeKey(s: Pick<SmhiStation, 'name' | 'catchment'>): string {
  let name = fold(s.name);
  const basin = fold(s.catchment ?? '');
  if (basin && basin !== '--' && name.endsWith(` ${basin}`)) name = name.slice(0, -basin.length - 1).trim();
  return name;
}

/**
 * Names to try for a station: the key itself, "GAUTSTRÄSK, ÖVRE" turned into
 * "övre gautsträsk", and both names of "LEDFAT (LEDVATTNET)".
 */
export function lakeKeys(s: Pick<SmhiStation, 'name' | 'catchment'>): string[] {
  let key = lakeKey(s);
  // "ATJIKEN (SILVERBERGSSJÖN": SMHI drops the closing bracket on some names.
  if (key.includes('(') && !key.includes(')')) key = `${key})`;
  const out = new Set<string>();
  const paren = /^(.*?)\s*\(([^)]+)\)\s*(.*)$/.exec(key);
  const base = paren ? [`${paren[1]} ${paren[3]}`.trim(), `${paren[2]} ${paren[3]}`.trim()] : [key];
  for (const k of base) {
    out.add(k);
    const comma = /^([^,]+),\s*([^,]+)$/.exec(k);
    if (comma) {
      out.add(`${comma[2]} ${comma[1]}`.trim());
    }
  }
  return [...out].filter((k) => k.length > 0);
}

/** A lake name matches when it equals the key, or the key is that name plus a part ("vänern vänersborgsviken"). */
export function nameMatches(key: string, lakeName: string): boolean {
  const n = fold(lakeName);
  return n.length > 0 && (key === n || key.startsWith(`${n} `));
}

/** Great-circle distance, km. */
export function distanceKm(a: LatLon, b: LatLon): number {
  const r = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * How far a station may sit from the lake's Wikidata point: 5 km plus 2.5 times the
 * side of a square of the lake's area. Gauges sit on the shore or at the outlet, and the
 * point is the middle of the lake, so a long lake needs room: the Torneträsk station is
 * 40 km from the lake's point (limit 50 km), the Vänern station 76 km (limit 193 km).
 */
export const maxStationGapKm = (areaKm2: number) => 5 + 2.5 * Math.sqrt(areaKm2);

export interface SmhiLake {
  qid: string;
  name: string;
  areaKm2: number;
  /** Station to the lake's Wikidata point, km. */
  gapKm: number;
  /**
   * The named part of the lake the station sits on ("vänersborgsviken" for "VÄNERN
   * Vänersborgsviken"), or null when the station names the whole lake. "vid <place>" and
   * "(NR n) <place>" pick one of several lakes of that name, so they are not parts.
   */
  part: string | null;
}

/** The part of the lake a station names after the lake's name, or null (see SmhiLake.part). */
export function lakePart(stationName: string, key: string, lakeName: string): string | null {
  const n = fold(lakeName);
  if (key === n) return null;
  const rest = key.slice(n.length).trim();
  if (rest === '' || rest.startsWith('vid ') || /\(\s*nr\s*\d+\s*\)/i.test(stationName)) return null;
  return rest;
}

/**
 * The lake the station is named after: same name, close enough; the nearest if several.
 * Null when no lake with the name is near (river stations usually end here).
 */
export function matchLake(lakes: WikidataLake[], station: Pick<SmhiStation, 'name' | 'catchment' | 'lat' | 'lon'>): SmhiLake | null {
  if (!hasPosition(station)) return null;
  const keys = lakeKeys(station);
  let best: SmhiLake | null = null;
  for (const l of lakes) {
    const hits = keys.filter((k) => nameMatches(k, l.name));
    if (hits.length === 0) continue;
    const gapKm = distanceKm(station, l);
    if (gapKm > maxStationGapKm(l.areaKm2)) continue;
    // An exact name beats a name plus a part.
    const parts = hits.map((k) => lakePart(station.name, k, l.name));
    const part = parts.includes(null) ? null : parts[0];
    if (!best || gapKm < best.gapKm) best = { qid: l.qid, name: l.name, areaKm2: l.areaKm2, gapKm: Math.round(gapKm * 10) / 10, part };
  }
  return best;
}

/** One Wikidata request for all Swedish lakes, then a match per station. */
export async function fetchSmhiLakes(dl: Downloader, stations: SmhiStation[]): Promise<Map<number, SmhiLake | null>> {
  const lakes = parseWikidataLakes(await dl.text(wikidataLakesUrl(), { accept: 'text/csv' }));
  return new Map(stations.filter(hasPosition).map((s) => [s.id, matchLake(lakes, s)]));
}

// ---------- records ----------

export interface SmhiRaw {
  thicknessStations: SmhiStation[];
  freezeUpStations: SmhiStation[];
  /** Station CSV text by station id. */
  thicknessCsv: Map<number, string>;
  freezeUpCsv: Map<number, string>;
  /**
   * Wikidata lake per station id; null when no lake with the station's name was found.
   * Freeze-up stations with too few seasons in the fetch window are not looked up and are absent.
   */
  lakes: Map<number, SmhiLake | null>;
}

export interface SmhiOptions {
  window?: SmhiWindow;
  /** Keep a reading only if it is at least this many days after the last kept one at that station. */
  minGapDays?: number;
  /** Keep readings of 0 cm (open water at the hole, or before the ice formed). */
  keepZero?: boolean;
  /** Readings above this are dropped as typing errors, cm. */
  maxCm?: number;
  /** Keep thickness stations only if they pass. */
  keepThicknessStation?: (id: number) => boolean;
  /** Keep freeze-up stations only if they pass. */
  keepFreezeUpStation?: (id: number) => boolean;
  /** Keep stations on a named part of a lake (a bay or basin); left out by default. */
  keepPartStations?: boolean;
  source?: string;
}

export function smhiLakeRef(s: SmhiStation, lake: SmhiLake): LakeRef {
  return {
    id: `smhi:${lake.qid}`,
    name: lake.name,
    center: { lat: s.lat, lon: s.lon },
    depthClass: depthClassFor(lake.areaKm2),
    areaKm2: lake.areaKm2,
    region: 'Sweden',
    note:
      `SMHI station ${s.id} "${s.name}" coordinates; area ${lake.areaKm2.toFixed(2)} km² from Wikidata ${lake.qid} ` +
      `(lake point ${lake.gapKm} km from the station)` +
      (lake.part ? `; the station is on part of the lake ("${lake.part}"), the area is the whole lake` : ''),
  };
}

const DAY_MS = 86_400_000;
const gapDays = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);

/** Thickness readings and freeze-up dates from raw SMHI downloads. Pure. */
export function smhiRecords(raw: SmhiRaw, opts: SmhiOptions = {}): RecordSet {
  const source = opts.source ?? 'SMHI';
  const w = opts.window ?? SMHI_WINDOW;
  const minGap = opts.minGapDays ?? 5;
  const maxCm = opts.maxCm ?? 200;
  const out: RecordSet = { thickness: [], iceOn: [], skipped: [] };
  const skip = (reason: string, line: number | null = null, src = source) => out.skipped.push({ source: src, line, reason });

  const refFor = (s: SmhiStation, src: string): LakeRef | null => {
    if (!hasPosition(s)) {
      skip(`station ${s.id} ${s.name}: no position (listed at 0°N 0°E)`, null, src);
      return null;
    }
    if (!raw.lakes.has(s.id)) {
      skip(`station ${s.id} ${s.name}: too few seasons in the fetch window, lake not looked up`, null, src);
      return null;
    }
    const lake = raw.lakes.get(s.id);
    if (!lake) {
      skip(`station ${s.id} ${s.name}: no Wikidata lake with that name near the station`, null, src);
      return null;
    }
    if (lake.part && !opts.keepPartStations) {
      skip(`station ${s.id} ${s.name}: on part of ${lake.name} ("${lake.part}"), not the open lake`, null, src);
      return null;
    }
    return smhiLakeRef(s, lake);
  };

  for (const s of raw.thicknessStations) {
    if (opts.keepThicknessStation && !opts.keepThicknessStation(s.id)) continue;
    const text = raw.thicknessCsv.get(s.id);
    if (text === undefined) continue;
    const lake = refFor(s, source);
    if (!lake) continue;
    const csv = parseSmhiCsv(text);
    for (const b of csv.bad) skip(b.reason, b.line);
    const rows = csv.rows.filter((r) => inSeasons(w, seasonStart(r.date))).sort((a, b) => (a.date < b.date ? -1 : 1));
    let last: string | null = null;
    for (const r of rows) {
      const cm = r.value!;
      if (cm < 0 || cm > maxCm) {
        skip(cm < 0 ? 'negative thickness' : `thickness over ${maxCm} cm`, r.line);
        continue;
      }
      if (cm === 0 && !opts.keepZero) {
        skip('reading of 0 cm (open water at the hole)', r.line);
        continue;
      }
      if (last !== null && gapDays(last, r.date) < minGap) {
        skip(`within ${minGap} days of the previous kept reading`, r.line);
        continue;
      }
      last = r.date;
      const rec: ThicknessRecord = { lake, date: r.date, iceCm: cm, source };
      out.thickness.push(rec);
    }
  }

  // Freeze-up: the earliest date SMHI gives in a season. A few seasons list two
  // dates (the lake froze, opened and froze again); the first is kept, as for SYKE.
  const fsrc = `${source} freeze-up`;
  for (const s of raw.freezeUpStations) {
    if (opts.keepFreezeUpStation && !opts.keepFreezeUpStation(s.id)) continue;
    const text = raw.freezeUpCsv.get(s.id);
    if (text === undefined) continue;
    const lake = refFor(s, fsrc);
    if (!lake) continue;
    const csv = parseSmhiCsv(text);
    for (const b of csv.bad) skip(b.reason, b.line, fsrc);
    const first = new Map<number, SmhiRow>();
    for (const r of csv.rows) {
      const start = Number(r.season!.slice(0, 4));
      if (!inSeasons(w, start)) continue;
      if (seasonStart(r.date) !== start) {
        skip(`freeze-up date ${r.date} lies outside its season ${r.season}`, r.line, fsrc);
        continue;
      }
      const prev = first.get(start);
      if (prev) skip(`second freeze-up date in season ${r.season}; the earlier one is kept`, prev.date < r.date ? r.line : prev.line, fsrc);
      if (!prev || r.date < prev.date) first.set(start, r);
    }
    for (const [, r] of [...first].sort((a, b) => a[0] - b[0])) {
      const rec: IceOnRecord = { lake, iceOn: r.date, source: fsrc };
      out.iceOn.push(rec);
    }
  }
  return out;
}

/**
 * Weather runs a record set needs: one per lake, station point and season, as the harness
 * keys its runs by lake id and point. Two stations on one lake count twice.
 */
export function lakeSeasons(r: RecordSet): number {
  const at = (l: LakeRef) => `${l.id}@${l.center.lat},${l.center.lon}`;
  const keys = new Set<string>();
  for (const t of r.thickness) keys.add(`${at(t.lake)}#${seasonStart(t.date)}`);
  for (const o of r.iceOn) keys.add(`${at(o.lake)}#${seasonStart(o.iceOn)}`);
  return keys.size;
}

// ---------- download ----------

export interface SmhiFetchOptions {
  window?: SmhiWindow;
  /** Download freeze-up files too (one request per station still observing in the window). */
  freezeUp?: boolean;
  /** Freeze-up stations need at least this many seasons in the window before their lake is looked up. */
  minFreezeUpSeasons?: number;
  onProgress?: (msg: string) => void;
}

/**
 * Downloads the station lists, every thickness file, the freeze-up files of stations
 * still observing inside the window, and one Wikidata request for the lake areas.
 * Every reply goes to the download cache, so a second run is offline.
 */
export async function fetchSmhi(dl: Downloader, opts: SmhiFetchOptions = {}): Promise<SmhiRaw> {
  const w = opts.window ?? SMHI_WINDOW;
  const firstDay = `${w.firstSeason}-09-01`;
  const lastDay = `${w.lastSeason + 1}-08-31`;
  const live = (s: SmhiStation) => hasPosition(s) && s.to >= firstDay && s.from <= lastDay;
  const log = opts.onProgress ?? (() => {});

  const thicknessStations = parseStationList(await dl.json(stationListUrl(SMHI_PARAM.thickness)));
  const freezeUpStations = opts.freezeUp === false ? [] : parseStationList(await dl.json(stationListUrl(SMHI_PARAM.freezeUp)));

  const thicknessCsv = new Map<number, string>();
  for (const s of thicknessStations.filter(live)) {
    thicknessCsv.set(s.id, await dl.text(stationCsvUrl(SMHI_PARAM.thickness, s.id), { accept: 'text/csv' }));
  }
  log(`SMHI thickness: ${thicknessCsv.size} station files`);

  const freezeUpCsv = new Map<number, string>();
  const minSeasons = opts.minFreezeUpSeasons ?? 5;
  const freezeUse: SmhiStation[] = [];
  for (const s of freezeUpStations.filter(live)) {
    const text = await dl.text(stationCsvUrl(SMHI_PARAM.freezeUp, s.id), { accept: 'text/csv' });
    freezeUpCsv.set(s.id, text);
    const seasons = new Set(parseSmhiCsv(text).rows.map((r) => Number(r.season!.slice(0, 4))).filter((y) => inSeasons(w, y)));
    if (seasons.size >= minSeasons) freezeUse.push(s);
  }
  log(`SMHI freeze-up: ${freezeUpCsv.size} station files, ${freezeUse.length} with ${minSeasons} or more seasons in the window`);

  const byId = new Map<number, SmhiStation>();
  for (const s of [...thicknessStations.filter((s) => thicknessCsv.has(s.id)), ...freezeUse]) byId.set(s.id, s);
  const lakes = await fetchSmhiLakes(dl, [...byId.values()]);
  log(`SMHI lakes: ${[...lakes.values()].filter(Boolean).length} of ${lakes.size} stations matched to a Wikidata lake`);

  return { thicknessStations, freezeUpStations, thicknessCsv, freezeUpCsv, lakes };
}

/** Reasons in a skipped list, counted, most common first. */
export function skippedSummary(skipped: Skipped[]): [string, number][] {
  const n = new Map<string, number>();
  for (const s of skipped) {
    const key = s.reason.replace(/^station \d+ [^:]*: /, 'station: ').replace(/\d{4}-\d{2}-\d{2}|\d{4}-\d{4}/g, '…');
    n.set(key, (n.get(key) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1]);
}
