// This winter's observations from agencies outside Finland that publish
// machine-readable files:
//   1. SMHI (Swedish Meteorological and Hydrological Institute), freeze-up
//      dates (parameter 5, Isläggning), one semicolon CSV per station.
//      Licence CC BY 4.0, source SMHI. SMHI marks this season's rows "O"
//      (not checked by SMHI yet).
//   2. NWS Alaska-Pacific River Forecast Center (APRFC), lake and river ice
//      thickness in inches, one JSON file per water year.
// Neither file gives a lake area, so each station's lake is written out in a
// table below with the area source. A station missing from its table is
// listed and not scored.
import { depthClassFor } from '../../src/core/lake/depth';
import { waterFromLookup, waterFromReverse, reverseUrl, type NominatimReverse } from '../../src/core/lake/nominatim';
import type { LatLon } from '../../src/core/types';
import type { LakeRef } from '../backtest/types';
import type { Observation } from './observations';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const INCH_CM = 2.54;

// ---------- SMHI ----------

export const SMHI_HYDRO = 'https://opendata-download-hydroobs.smhi.se/api/version/1.0';
export const SMHI_NAME = 'SMHI (Swedish Meteorological and Hydrological Institute), hydrological observations';
export const SMHI_LICENCE = 'CC BY 4.0 (Creative Commons Erkännande 4.0 SE), source: SMHI';
export const smhiStationListUrl = () => `${SMHI_HYDRO}/parameter/5.json`;
export const smhiFreezeCsvUrl = (id: number) => `${SMHI_HYDRO}/parameter/5/station/${id}/period/corrected-archive/data.csv`;

export interface SmhiStationRow {
  id: number;
  name: string;
  lat: number;
  lon: number;
  /** Last observation, YYYY-MM-DD (UTC). */
  to: string;
  active: boolean;
}

/** The station list of parameter 5. Stations without an id, a name or a position are dropped. */
export function parseSmhiStations(body: unknown): SmhiStationRow[] {
  const list = (body as { station?: unknown } | null)?.station;
  if (!Array.isArray(list)) return [];
  const out: SmhiStationRow[] = [];
  for (const s of list as Record<string, unknown>[]) {
    const id = typeof s.id === 'number' ? s.id : Number(s.key);
    const name = typeof s.name === 'string' ? s.name.trim() : '';
    const lat = Number(s.latitude);
    const lon = Number(s.longitude);
    if (!Number.isInteger(id) || !name || !Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    out.push({
      id,
      name,
      lat,
      lon,
      to: typeof s.to === 'number' ? new Date(s.to).toISOString().slice(0, 10) : '',
      active: s.active === true,
    });
  }
  return out;
}

/** Stations that may hold a freeze-up in the window: active, with a last observation on or after `from`. */
export function smhiStationsSince(stations: SmhiStationRow[], from: string): SmhiStationRow[] {
  return stations.filter((s) => s.active && s.to >= from).sort((a, b) => a.id - b.id);
}

/** Freeze-up dates of one season ("2026-2027") in a station CSV, in file order. */
export function smhiFreezeDates(csv: string, season: string): { date: string; quality: string }[] {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  const head = lines.findIndex((l) => l.startsWith('Säsong;'));
  if (head < 0) return [];
  const out: { date: string; quality: string }[] = [];
  for (const raw of lines.slice(head + 1)) {
    const c = raw.split(';').map((x) => x.trim());
    if (c[0] !== season) continue;
    const date = (c[1] ?? '').slice(0, 10);
    if (DATE.test(date)) out.push({ date, quality: c[2] ?? '' });
  }
  return out;
}

/** A station's lake, with the area from Wikidata (CC0). */
export interface SmhiLake {
  /** The Wikidata item of the lake. */
  qid: string;
  /** The lake's name on Wikidata. */
  name: string;
  areaKm2: number;
  /** Why this item is the station's lake, and anything to know about it. */
  why: string;
}

/**
 * Lakes of the SMHI stations that reported a freeze-up in winter 2026-27, by
 * station id. Each was matched by hand on 22 Dec 2026 from Wikidata: an item
 * with the station's lake name (or an alias of it) near the station. Distances
 * are from the station to the item's point (haversine, R 6,371 km). Areas are
 * Wikidata's P2046 in km² (hectare values converted).
 */
export const SMHI_LAKES: ReadonlyMap<number, SmhiLake> = new Map([
  [70031, { qid: 'Q16496308', name: 'Allgunnen', areaKm2: 13.642, why: 'Allgunnen in the Lagan basin, 3.3 km from the station' }],
  [70042, { qid: 'Q18106239', name: 'Nömmen', areaKm2: 15.412, why: 'Nömmen, 3.6 km from the station' }],
  [70120, { qid: 'Q211425', name: 'Hjälmaren', areaKm2: 483.0, why: 'the station sits in Hemfjärden, the western basin of Hjälmaren, 23.8 km from the item point; scored with the whole lake, as the app sizes a lake by its whole outline' }],
  [70292, { qid: 'Q18184460', name: 'Stödesjön', areaKm2: 16.285, why: 'Stödesjön, 8.5 km from the station (the item point is at the far end of the lake)' }],
  [70314, { qid: 'Q18097247', name: 'Malmagen', areaKm2: 2.521, why: 'Malmagen, 2.3 km from the station' }],
  [70325, { qid: 'Q18096425', name: 'Sösjön', areaKm2: 1.703, why: 'Sösjön in Jämtland, 2.1 km from the station' }],
  [70357, { qid: 'Q629354', name: 'Storsjön', areaKm2: 456.267, why: 'Storsjön in Jämtland, 2.9 km from the station' }],
  [70398, { qid: 'Q18103486', name: 'Äcklingen', areaKm2: 7.858, why: 'Äcklingen, 4.0 km from the station' }],
  [70446, { qid: 'Q1018507', name: 'Bygdeträsket', areaKm2: 29.23, why: 'Bygdeträsket, 7.5 km from the station' }],
  [70466, { qid: 'Q17520716', name: 'Yttre-Klippträsket', areaKm2: 2.399, why: 'Yttre-Klippträsket, 1.0 km from the station' }],
  [70469, { qid: 'Q17543176', name: 'Inre-Klippträsket', areaKm2: 1.019, why: 'SMHI writes the station "Inre-Kippträsket"; Inre-Klippträsket is 1.2 km away' }],
  [70490, { qid: 'Q17538490', name: 'Lilla Skäppträsket', areaKm2: 2.777, why: 'SMHI writes the station "Lilla Skeppträsket"; Lilla Skäppträsket is 1.3 km away' }],
  [70512, { qid: 'Q17559632', name: 'Geavhta', areaKm2: 31.63, why: 'Wikidata gives Göuta as another name of Geavhta, 8.6 km from the station' }],
  [70520, { qid: 'Q3378204', name: 'Överst-Juktan', areaKm2: 23.139, why: 'Wikidata gives Överstjuktan as another name of Överst-Juktan, 10.8 km from the station (a long reservoir)' }],
  [70545, { qid: 'Q18140328', name: 'Kamlungträsket', areaKm2: 10.689, why: 'Kamlungträsket, 5.8 km from the station' }],
  [70582, { qid: 'Q18140005', name: 'Tjåmotisjávrre', areaKm2: 16.332, why: 'Tjåmotisjávrre (Tjåmotisjaure), 3.1 km from the station' }],
  [70588, { qid: 'Q10660250', name: 'Saittajärvi', areaKm2: 3.519, why: 'Saittajärvi near Pajala, 1.4 km from the station' }],
  [70592, { qid: 'Q2476432', name: 'Jukkasjärvi', areaKm2: 13.426, why: 'the lake Jukkasjärvi, 6.2 km from the station' }],
]);

const titleCase = (s: string) =>
  s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());

export function smhiLakeRef(s: SmhiStationRow, lake: SmhiLake): LakeRef {
  return {
    id: `smhi:${s.id}`,
    name: titleCase(s.name),
    center: { lat: s.lat, lon: s.lon },
    depthClass: depthClassFor(lake.areaKm2),
    areaKm2: lake.areaKm2,
    region: 'Sweden',
    note:
      `SMHI station ${s.id} "${s.name}" coordinates; area ${lake.areaKm2.toFixed(2)} km² from Wikidata ${lake.qid} ` +
      `(https://www.wikidata.org/wiki/${lake.qid}), ${lake.why}`,
  };
}

export interface AgencyBuilt {
  observations: Observation[];
  /** Stations or sites that gave no observation, and why. */
  skipped: { row: string; reason: string }[];
}

/**
 * SMHI freeze-up rows of the season that starts in the year of `opts.retrieved`'s
 * winter, for the given stations. Every freeze-up date of the season is kept
 * (a lake can freeze, open and freeze again); the scorer picks the first in the window.
 */
export function smhiObservations(
  stations: SmhiStationRow[],
  csvs: ReadonlyMap<number, string>,
  opts: { retrieved: string; windowFrom: string; season?: string; lakes?: ReadonlyMap<number, SmhiLake> },
): AgencyBuilt {
  const lakes = opts.lakes ?? SMHI_LAKES;
  const season = opts.season ?? '2026-2027';
  const out: AgencyBuilt = { observations: [], skipped: [] };
  for (const s of stations) {
    const csv = csvs.get(s.id);
    if (csv === undefined) {
      out.skipped.push({ row: `SMHI station ${s.id} ${s.name}`, reason: 'no CSV' });
      continue;
    }
    const dates = smhiFreezeDates(csv, season);
    if (dates.length === 0) {
      out.skipped.push({ row: `SMHI station ${s.id} ${s.name}`, reason: `no freeze-up row for ${season}` });
      continue;
    }
    const lake = lakes.get(s.id);
    const ref: LakeRef = lake
      ? smhiLakeRef(s, lake)
      : {
          id: `smhi:${s.id}`,
          name: titleCase(s.name),
          center: { lat: s.lat, lon: s.lon },
          depthClass: 'small',
          areaKm2: 1,
          region: 'Sweden',
          note: `SMHI station ${s.id} "${s.name}" coordinates; area unknown`,
        };
    const seen = new Set<string>();
    for (const d of dates) {
      if (seen.has(d.date)) continue;
      seen.add(d.date);
      out.observations.push({
        id: `smhi:${s.id}:ice-on:${d.date}`,
        lake: ref,
        kind: 'ice-on',
        event: 'freeze-up',
        date: d.date,
        sourceName: SMHI_NAME,
        sourceUrl: smhiFreezeCsvUrl(s.id),
        retrieved: opts.retrieved,
        inWindow: d.date >= opts.windowFrom && d.date <= opts.retrieved,
        ...(lake ? {} : { unscored: 'no lake with a known area was matched to this station, so the size class would be a guess' }),
        note: `SMHI season ${season}, freeze-up (Isläggning) ${d.date}, quality code ${d.quality || 'none'} (O: not checked by SMHI)`,
      });
    }
  }
  return out;
}

// ---------- NWS Alaska-Pacific River Forecast Center ----------

export const APRFC_NAME = 'NWS Alaska-Pacific River Forecast Center, ice thickness map';
export const APRFC_PAGE = 'https://www.weather.gov/aprfc/IceThickness';
export const aprfcYearUrl = (year: number) => `https://www.weather.gov/source/aprfc/it_${year}.json`;

/** Alaska Standard Time is UTC minus 9 hours. */
const AKST_MS = 9 * 3_600_000;

/** The Alaska calendar day of an APRFC time, read as UTC ("2026-12-02 02:00:00" is 1 Dec in Alaska). */
export function alaskaDay(utc: string): string | null {
  const t = Date.parse(`${utc.trim().replace(' ', 'T')}Z`);
  if (!Number.isFinite(t)) return null;
  return new Date(t - AKST_MS).toISOString().slice(0, 10);
}

export interface AprfcLake {
  name: string;
  areaKm2: number;
  /** Where the area comes from. */
  source: string;
}

/**
 * Lakes of the APRFC sites, by site id (lid), with the area of the lake the
 * app finds at the site's point (OpenStreetMap through Nominatim, read by the
 * app's own reader on 22 Dec 2026; replies in data/raw/osm/). Sites on rivers
 * are not here. Sites missing from this table are listed and not scored.
 */
const OSM = (id: string, how: string) => `OpenStreetMap ${id} (https://www.openstreetmap.org/${id.replace('osm:', '')}), ${how}`;
export const APRFC_LAKES: ReadonlyMap<string, AprfcLake> = new Map([
  ['BRLA2', { name: 'Birch Lake', areaKm2: 3.239, source: OSM('osm:relation/11208732', 'the outline that holds the site point') }],
  ['SMLA2', { name: 'Smith Lake', areaKm2: 0.105, source: OSM('osm:way/60710149', 'the outline that holds the site point') }],
  ['CTLA2', { name: 'Cottonwood Lake', areaKm2: 1.055, source: OSM('osm:way/218897471', 'the outline that holds the site point') }],
  ['LHIA2', { name: 'Lake Hood', areaKm2: 0.482, source: OSM('osm:relation/2314121', 'found by the name "Lake Hood, Anchorage"; the site point is on Campbell Creek in OSM, 1.2 km from the centre of the lake outline') }],
  ['LMHA2', { name: 'Lake Minchumina', areaKm2: 57.541, source: OSM('osm:relation/7236841', 'found by the name; the site point is on the North Fork Kuskokwim River in OSM, 3.0 km from the centre of the lake outline') }],
  ['OLNA2', { name: 'Olnes Pond', areaKm2: 0.06, source: OSM('osm:relation/7371131', 'found by the name "Olnes Pond"; its search point is 0.2 km from the site') }],
]);

export interface AprfcSite {
  lid: string;
  name: string;
  lat: number;
  lon: number;
  /** [UTC time, inches] pairs. */
  data: [string, string][];
}

/** Every site of every month of one water-year file. A site that appears in two months appears twice. */
export function parseAprfc(body: unknown): AprfcSite[] {
  const months = (body as { months?: Record<string, unknown> } | null)?.months;
  if (!months || typeof months !== 'object') return [];
  const out: AprfcSite[] = [];
  for (const fc of Object.values(months)) {
    const feats = (fc as { features?: unknown })?.features;
    if (!Array.isArray(feats)) continue;
    for (const f of feats as Record<string, unknown>[]) {
      const p = f.properties as Record<string, unknown> | undefined;
      const g = f.geometry as { coordinates?: unknown } | undefined;
      const c = Array.isArray(g?.coordinates) ? (g!.coordinates as unknown[]) : [];
      const lon = Number(c[0]);
      const lat = Number(c[1]);
      if (!p || typeof p.lid !== 'string' || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const data = Array.isArray(p.data)
        ? (p.data as unknown[]).filter((d): d is [string, string] => Array.isArray(d) && typeof d[0] === 'string').map((d) => [d[0], String(d[1])] as [string, string])
        : [];
      out.push({ lid: p.lid, name: typeof p.name === 'string' ? p.name.trim() : p.lid, lat, lon, data });
    }
  }
  return out;
}

const RIVER_SITE = /\briver\b/i;

/**
 * APRFC thickness rows, one per site and Alaska day, from `opts.from` on
 * (a water-year file also holds last winter's spring). Readings are in whole inches.
 */
export function aprfcObservations(
  sites: AprfcSite[],
  opts: { retrieved: string; windowFrom: string; from: string; sourceUrl: string; lakes?: ReadonlyMap<string, AprfcLake> },
): AgencyBuilt {
  const lakes = opts.lakes ?? APRFC_LAKES;
  const out: AgencyBuilt = { observations: [], skipped: [] };
  const seen = new Set<string>();
  for (const site of sites) {
    const s = { ...site, data: site.data.filter(([t]) => (alaskaDay(t) ?? '9999') >= opts.from) };
    if (s.data.length === 0) continue;
    if (RIVER_SITE.test(s.name)) {
      out.skipped.push({ row: `APRFC ${s.lid} ${s.name}`, reason: 'river site, not a lake' });
      continue;
    }
    const lake = lakes.get(s.lid);
    const ref: LakeRef = {
      id: `aprfc:${s.lid}`,
      name: lake?.name ?? s.name.replace(/\s+Ice\b.*$/i, ''),
      center: { lat: s.lat, lon: s.lon },
      depthClass: lake ? depthClassFor(lake.areaKm2) : 'small',
      areaKm2: lake?.areaKm2 ?? 1,
      region: 'Alaska',
      note: lake
        ? `APRFC site ${s.lid} "${s.name}" coordinates; area ${lake.areaKm2.toFixed(2)} km² from ${lake.source}`
        : `APRFC site ${s.lid} "${s.name}" coordinates; area unknown`,
    };
    for (const [time, v] of s.data) {
      const date = alaskaDay(time);
      const inches = Number(v);
      const row = `APRFC ${s.lid} ${time}`;
      if (!date || !Number.isFinite(inches) || inches < 0) {
        out.skipped.push({ row, reason: `no usable time or value (${time}, ${v})` });
        continue;
      }
      const id = `aprfc:${s.lid}:thickness:${date}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.observations.push({
        id,
        lake: ref,
        kind: 'thickness',
        date,
        iceCm: Math.round(inches * INCH_CM * 100) / 100,
        sourceName: APRFC_NAME,
        sourceUrl: opts.sourceUrl,
        retrieved: opts.retrieved,
        inWindow: date >= opts.windowFrom && date <= opts.retrieved,
        ...(lake ? {} : { unscored: 'the lake at this site has no known area, so the size class would be a guess' }),
        note: `${inches} in measured at ${time} UTC (Alaska day ${date}); map page ${APRFC_PAGE}`,
      });
    }
  }
  return out;
}

// ---------- OpenStreetMap lake at a point (the app's reader) ----------

/** A point to look up, or (with q) a place name to search for when the known point is not on the water. */
export interface PointIn {
  key: string;
  lat?: number;
  lon?: number;
  q?: string;
}

/** Nominatim search with outlines, as the app's reverse lookup asks for them. */
export function nominatimSearchUrl(q: string): string {
  const u = new URLSearchParams({ format: 'jsonv2', polygon_geojson: '1', polygon_threshold: '0.0003', limit: '5', q });
  return `https://nominatim.openstreetmap.org/search?${u}`;
}

/**
 * The first search result that is still water, read as the app reads a lake
 * picked by name (waterFromLookup at the result's own point). Pure.
 */
export function osmLakeFromSearch(key: string, q: string, results: (NominatimReverse & { lat?: string; lon?: string })[]): OsmLakeOut {
  for (const r of Array.isArray(results) ? results : []) {
    const p = { lat: Number(r.lat), lon: Number(r.lon) };
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
    const hit = waterFromLookup(r, p);
    if (!hit) continue;
    return {
      key,
      point: p,
      url: nominatimSearchUrl(q),
      lake: { id: hit.lake.id, name: hit.lake.name, areaKm2: Math.round(hit.lake.areaKm2 * 1000) / 1000, bay: hit.bay, center: hit.lake.center },
    };
  }
  return { key, point: { lat: NaN, lon: NaN }, url: nominatimSearchUrl(q), lake: null };
}

export interface OsmLakeOut {
  key: string;
  point: LatLon;
  /** Null when no still water holds the point. */
  lake: { id: string; name: string | null; areaKm2: number; bay: boolean; center: LatLon } | null;
  url: string;
}

/** The lake (or bay) a reverse-lookup reply gives for a point, as the app reads it. Pure. */
export function osmLakeFromReply(key: string, p: LatLon, reply: NominatimReverse): OsmLakeOut {
  const hit = waterFromReverse(reply, p);
  return {
    key,
    point: p,
    url: reverseUrl(p),
    lake: hit
      ? {
          id: hit.lake.id,
          name: hit.lake.name,
          areaKm2: Math.round(hit.lake.areaKm2 * 1000) / 1000,
          bay: hit.bay,
          center: hit.lake.center,
        }
      : null,
  };
}

