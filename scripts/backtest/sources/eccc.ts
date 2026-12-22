// ECCC Lake Ice Database (thickness and composition), CSV, Latin-1.
// Open Government Licence - Canada. Late-winter drill surveys, often many holes a day.
//   https://data-donnees.az.ec.gc.ca/api/file?path=%2Fwater%2Fscientificknowledge%2Flake-ice-database%2FECCC_LI-TC_v7.csv
import { depthClassFor } from '../../../src/core/lake/depth';
import { parseCsv } from '../csv';
import type { LakeRef, RecordSet, ThicknessRecord } from '../types';
import type { Downloader } from './http';

export const ECCC_LID_URL =
  'https://data-donnees.az.ec.gc.ca/api/file?path=%2Fwater%2Fscientificknowledge%2Flake-ice-database%2FECCC_LI-TC_v7.csv';

/**
 * Areas and regions per site. The database gives no area, so every area here is a
 * guess written from memory and only meant to land in the right size class, unless
 * the entry names a source. Mean depth is given only where a source states it.
 */
export const ECCC_SITES: Record<string, { areaKm2: number; region: string; guess: string; meanDepthM?: number; depthSource?: string }> = {
  'Crystal Lake': {
    areaKm2: 0.375,
    region: 'Wisconsin',
    guess: '0.375 km² (37.5 ha) from the NTL-LTER core study lakes table',
    meanDepthM: 10.4,
    depthSource: 'NTL-LTER core study lakes table, https://lter.limnology.wisc.edu/core-study-lakes/',
  },
  'Little Turkey Lake': { areaKm2: 0.19, region: 'Ontario', guess: 'about 0.2 km² (Turkey Lakes watershed), from memory' },
  'Lake 239': { areaKm2: 0.54, region: 'Ontario', guess: 'about 0.54 km² (Experimental Lakes Area), from memory' },
  'Pavilion Lake': { areaKm2: 5.7, region: 'British Columbia', guess: 'about 5.7 km², from memory' },
  'Duffey Lake': { areaKm2: 2.5, region: 'British Columbia', guess: 'a few km², rough guess' },
  'Knob Lake': { areaKm2: 1.5, region: 'Quebec-Labrador', guess: 'about 1.5 km², rough guess' },
  'Ramsay Lake': { areaKm2: 1, region: 'Manitoba (Churchill)', guess: 'about 1 km², rough guess (the coordinates put it near Churchill)' },
  'Kluane Lake': { areaKm2: 409, region: 'Yukon', guess: 'about 400 km², from memory' },
  'MST Pond': { areaKm2: 0.05, region: 'Alaska', guess: 'a pond, by its name; 0.05 km² guessed' },
  'Lake Tornetrask': { areaKm2: 332, region: 'Sweden', guess: 'about 330 km², from memory' },
  'Noell Lake': { areaKm2: 1.6, region: 'Northwest Territories', guess: 'about 1.6 km², rough guess' },
  'Resolute Lake': { areaKm2: 1.2, region: 'Nunavut', guess: 'about 1.2 km², rough guess' },
  'Colour Lake': { areaKm2: 0.3, region: 'Nunavut', guess: 'rough guess' },
  'Lake Hazen': { areaKm2: 540, region: 'Nunavut', guess: 'about 540 km², from memory' },
  'Lower Dumbell Lake': { areaKm2: 0.5, region: 'Nunavut', guess: 'rough guess' },
};

const MON: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** "5-Mar-10" and "Februay 1, 2020" (sic) to YYYY-MM-DD. Two-digit years are 20xx. */
export function ecccDate(s: string): string | null {
  const t = s.trim();
  let m = /^(\d{1,2})-([A-Za-z]{3})-(\d{2})$/.exec(t);
  if (m) {
    const mon = MON[m[2].toLowerCase()];
    if (!mon) return null;
    return `20${m[3]}-${String(mon).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  m = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/.exec(t);
  if (m) {
    const mon = MON[m[1].slice(0, 3).toLowerCase()];
    if (!mon) return null;
    return `${m[3]}-${String(mon).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  return null;
}

export interface EcccHole {
  site: string;
  date: string;
  lat: number;
  lon: number;
  totalCm: number;
}

/** Every drill hole with a total ice value. The file's header block is skipped. */
export function ecccHoles(text: string): { holes: EcccHole[]; skipped: number } {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('Site Name,'));
  if (start < 0) return { holes: [], skipped: 0 };
  const table = parseCsv(lines.slice(start).join('\n'));
  const holes: EcccHole[] = [];
  let skipped = 0;
  for (const { row } of table.rows) {
    const site = (row['Site Name'] ?? '').trim();
    if (!site) continue;
    const date = ecccDate(row['Sample Date'] ?? '');
    const lat = Number(row.Latitude);
    const lon = Number(row.Longitude);
    const total = Number(row['Total Ice']);
    if (!date || !Number.isFinite(lat) || !Number.isFinite(lon) || row['Total Ice'] === '' || !Number.isFinite(total)) {
      skipped++;
      continue;
    }
    holes.push({ site, date, lat, lon, totalCm: Math.round(total * 1000) / 10 });
  }
  return { holes, skipped };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
};

export interface EcccOptions {
  /** Keep surveys whose date passes. */
  keepDate: (date: string) => boolean;
  /** Sites at or north of this latitude are left out (multi-year ice; a September season start does not hold). */
  maxLat?: number;
  source?: string;
}

/**
 * One record per lake and survey day: the median of that day's holes. The thinnest
 * hole is kept in the record's source text, so a report can show the spread.
 */
export function ecccRecords(text: string, opts: EcccOptions): RecordSet & { thinnest: Map<ThicknessRecord, number> } {
  const source = opts.source ?? 'ECCC Lake Ice Database';
  const maxLat = opts.maxLat ?? 70;
  const { holes, skipped } = ecccHoles(text);
  const out: RecordSet & { thinnest: Map<ThicknessRecord, number> } = {
    thickness: [],
    iceOn: [],
    skipped: Array.from({ length: skipped }, () => ({ source, line: null, reason: 'hole without date, position or total ice' })),
    thinnest: new Map(),
  };

  const bySite = new Map<string, EcccHole[]>();
  for (const h of holes) bySite.set(h.site, [...(bySite.get(h.site) ?? []), h]);

  for (const [site, list] of bySite) {
    const lat = median(list.map((h) => h.lat));
    const lon = median(list.map((h) => h.lon));
    const info = ECCC_SITES[site];
    if (lat >= maxLat) {
      out.skipped.push({ source, line: null, reason: `site at ${lat.toFixed(1)}°N, north of ${maxLat}°N: ${site}` });
      continue;
    }
    const area = info?.areaKm2 ?? 1;
    const lake: LakeRef = {
      id: `eccc:${site.toLowerCase().replace(/\s+/g, '-')}`,
      name: site,
      center: { lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4 },
      depthClass: depthClassFor(area),
      areaKm2: area,
      ...(info?.meanDepthM ? { meanDepthM: info.meanDepthM, depthSource: info.depthSource } : {}),
      region: info?.region ?? 'unknown',
      note: `median of the survey hole positions; area ${info ? info.guess : 'unknown, guessed 1 km²'}`,
    };
    const byDate = new Map<string, number[]>();
    for (const h of list) {
      if (!opts.keepDate(h.date)) continue;
      byDate.set(h.date, [...(byDate.get(h.date) ?? []), h.totalCm]);
    }
    for (const [date, cms] of [...byDate].sort()) {
      const rec: ThicknessRecord = { lake, date, iceCm: Math.round(median(cms) * 10) / 10, source };
      out.thickness.push(rec);
      out.thinnest.set(rec, Math.min(...cms));
    }
  }
  return out;
}

export async function fetchEccc(dl: Downloader): Promise<string> {
  return dl.text(ECCC_LID_URL, { accept: 'text/csv', encoding: 'latin1' });
}
