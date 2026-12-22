// Minnesota DNR ice-in dates (keyless JSON, CORS *). No licence statement was found.
//   https://maps.dnr.state.mn.us/cgi-bin/climatology/ice_in_by_year.cgi?year=2025
// Lake area comes from the DNR LakeFinder record for the same lake id:
//   https://maps.dnr.state.mn.us/cgi-bin/lakefinder/detail.cgi?type=lake_survey&id=27013300
import { depthClassFor } from '../../../src/core/lake/depth';
import type { IceOnRecord, LakeRef, RecordSet } from '../types';
import type { Downloader } from './http';

export const DNR = 'https://maps.dnr.state.mn.us/cgi-bin';
export const ACRE_KM2 = 0.004046856;
export const FOOT_M = 0.3048;

export interface DnrIceIn {
  id: string;
  name: string;
  lat: number;
  lon: number;
  ice_in_date: string;
}

export interface DnrLakeInfo {
  id: string;
  areaAcres: number | null;
  meanDepthFeet: number | null;
}

export const iceInByYearUrl = (year: number) => `${DNR}/climatology/ice_in_by_year.cgi?year=${year}`;
export const lakeFinderUrl = (id: string) => `${DNR}/lakefinder/detail.cgi?type=lake_survey&id=${encodeURIComponent(id)}`;

/** The results list of one ice_in_by_year reply; an empty list when the year has none. */
export function parseIceInYear(body: unknown): DnrIceIn[] {
  const b = body as { status?: string; results?: unknown } | null;
  if (!b || b.status !== 'SUCCESS' || !Array.isArray(b.results)) return [];
  const out: DnrIceIn[] = [];
  for (const r of b.results as Record<string, unknown>[]) {
    const id = typeof r.id === 'string' ? r.id : null;
    const date = typeof r.ice_in_date === 'string' ? r.ice_in_date : null;
    const lat = typeof r.lat === 'number' ? r.lat : Number(r.lat);
    const lon = typeof r.lon === 'number' ? r.lon : Number(r.lon);
    if (!id || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    out.push({ id, name: typeof r.name === 'string' ? r.name : id, lat, lon, ice_in_date: date });
  }
  return out;
}

export function parseLakeFinder(id: string, body: unknown): DnrLakeInfo {
  const r = (body as { result?: Record<string, unknown> } | null)?.result ?? {};
  const n = (v: unknown) => {
    const x = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    return Number.isFinite(x) && x > 0 ? x : null;
  };
  return { id, areaAcres: n(r.areaAcres), meanDepthFeet: n(r.meanDepthFeet) };
}

export function dnrLakeRef(row: Pick<DnrIceIn, 'id' | 'name' | 'lat' | 'lon'>, info: DnrLakeInfo | undefined): LakeRef {
  const areaKm2 = info?.areaAcres ? info.areaAcres * ACRE_KM2 : null;
  const area = areaKm2 ?? 2;
  const depthM = info?.meanDepthFeet ? Math.round(info.meanDepthFeet * FOOT_M * 10) / 10 : null;
  return {
    id: `mndnr:${row.id}`,
    name: row.name,
    center: { lat: row.lat, lon: row.lon },
    depthClass: depthClassFor(area),
    areaKm2: Math.round(area * 1000) / 1000,
    ...(depthM ? { meanDepthM: depthM, depthSource: `MN DNR LakeFinder ${row.id}, meanDepthFeet` } : {}),
    region: 'Minnesota',
    note:
      'coordinates from the DNR ice-in record (lake point, not checked against the shore); ' +
      (areaKm2 === null
        ? 'area missing in LakeFinder, guessed 2 km²'
        : `area ${areaKm2.toFixed(2)} km² from DNR LakeFinder` +
          (depthM ? `; mean depth ${depthM.toFixed(1)} m` : '')),
  };
}

export function dnrRecords(rows: DnrIceIn[], info: Map<string, DnrLakeInfo>, source = 'MN DNR ice-in'): RecordSet {
  const out: RecordSet = { thickness: [], iceOn: [], skipped: [] };
  for (const row of rows) {
    const rec: IceOnRecord = { lake: dnrLakeRef(row, info.get(row.id)), iceOn: row.ice_in_date, source };
    out.iceOn.push(rec);
  }
  return out;
}

export async function fetchDnrYears(dl: Downloader, years: number[]): Promise<DnrIceIn[]> {
  const out: DnrIceIn[] = [];
  for (const y of years) out.push(...parseIceInYear(await dl.json(iceInByYearUrl(y))));
  return out;
}

export async function fetchDnrLakeInfo(dl: Downloader, ids: string[]): Promise<Map<string, DnrLakeInfo>> {
  const out = new Map<string, DnrLakeInfo>();
  for (const id of ids) {
    try {
      out.set(id, parseLakeFinder(id, await dl.json(lakeFinderUrl(id))));
    } catch {
      out.set(id, { id, areaAcres: null, meanDepthFeet: null });
    }
  }
  return out;
}
