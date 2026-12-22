// Wisconsin State Climatology Office freeze-over dates for the Madison lakes.
// HTML tables; no licence stated (university web page).
//   https://climatology.nelson.wisc.edu/first-order-station-climate-data/madison-climate/lake-ice/
import { depthClassFor } from '../../../src/core/lake/depth';
import type { IceOnRecord, LakeRef, RecordSet } from '../types';
import type { Downloader } from './http';

const BASE = 'https://climatology.nelson.wisc.edu/first-order-station-climate-data/madison-climate/lake-ice';

export interface MadisonLake {
  key: 'mendota' | 'monona' | 'wingra';
  url: string;
  ref: LakeRef;
}

/**
 * Mean depths and Monona's area: NTL-LTER "Core Study Lakes", Southern Lake Attributes
 * table (NTL_LAKES_URL, read 22 Dec 2026): Mendota 3,961.2 ha, mean depth 12.8 m;
 * Monona 1,359.8 ha, 8.2 m; Wingra 136.2 ha, 2.7 m.
 * Points and areas. Mendota and Wingra: the points and OpenStreetMap areas from
 * notes/rough-run.md (Mendota is the app's demo point), kept because the app reads
 * OpenStreetMap. Monona: a point near the middle of the lake written by hand, and the
 * NTL-LTER area.
 */
export const NTL_LAKES_URL = 'https://lter.limnology.wisc.edu/core-study-lakes/';
const NTL_DEPTH = `NTL-LTER core study lakes table, ${NTL_LAKES_URL}`;

export const MADISON_LAKES: MadisonLake[] = [
  {
    key: 'mendota',
    url: `${BASE}/history-of-ice-freezing-and-thawing-on-lake-mendota/`,
    ref: lake('mendota', 'Lake Mendota', 43.105, -89.42, 39.9, 12.8, 'demo point and OSM area from notes/rough-run.md; mean depth 12.8 m from NTL-LTER'),
  },
  {
    key: 'monona',
    url: `${BASE}/history-of-ice-freezing-and-thawing-on-lake-monona/`,
    ref: lake('monona', 'Lake Monona', 43.065, -89.36, 13.6, 8.2, 'point written by hand, not checked against the shore; area 13.6 km² and mean depth 8.2 m from NTL-LTER'),
  },
  {
    key: 'wingra',
    url: `${BASE}/history-of-ice-freezing-and-thawing-on-lake-wingra/`,
    ref: lake('wingra', 'Lake Wingra', 43.053, -89.418, 1.3, 2.7, 'point written by hand; OSM area from notes/rough-run.md; mean depth 2.7 m from NTL-LTER'),
  },
];

function lake(key: string, name: string, lat: number, lon: number, areaKm2: number, meanDepthM: number, note: string): LakeRef {
  return {
    id: `wisc:${key}`,
    name,
    center: { lat, lon },
    depthClass: depthClassFor(areaKm2),
    areaKm2,
    meanDepthM,
    depthSource: NTL_DEPTH,
    region: 'Wisconsin',
    note,
  };
}

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

const decode = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#8211;|&ndash;/g, '–')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** Table rows as cell text. */
export function htmlRows(html: string): string[][] {
  const rows: string[][] = [];
  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    rows.push([...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => decode(c[1])));
  }
  return rows;
}

/**
 * The earliest freeze-over date of each winter. A winter can have several rows
 * (Mendota 2024-25) or several dates in one cell (Wingra 2023-24); a short freeze
 * that opened again still counts, because it is the first ice-on.
 */
export function freezeOverDates(html: string): { winter: string; date: string; all: string[] }[] {
  const byWinter = new Map<string, string[]>();
  for (const cells of htmlRows(html)) {
    const m = /^(\d{4})-(\d{2})$/.exec(cells[0] ?? '');
    if (!m || cells.length < 2) continue;
    // The label is rebuilt from its first year: the Monona table has a "2019-90" typo for 2019-20.
    const y0 = Number(m[1]);
    const winter = `${y0}-${String((y0 + 1) % 100).padStart(2, '0')}`;
    for (const part of cells[1].split(',')) {
      const d = /^\s*([A-Za-z]+)\s+(\d{1,2})\s*$/.exec(part);
      if (!d) continue;
      const month = MONTHS[d[1].toLowerCase()];
      if (!month) continue;
      const year = month >= 7 ? y0 : y0 + 1;
      const iso = `${year}-${String(month).padStart(2, '0')}-${d[2].padStart(2, '0')}`;
      const list = byWinter.get(winter) ?? [];
      list.push(iso);
      byWinter.set(winter, list);
    }
  }
  return [...byWinter].map(([winter, all]) => {
    const sorted = [...all].sort();
    return { winter, date: sorted[0], all: sorted };
  });
}

export function madisonRecords(pages: { lake: MadisonLake; html: string }[], winters: (w: string) => boolean): RecordSet {
  const out: RecordSet = { thickness: [], iceOn: [], skipped: [] };
  for (const { lake: l, html } of pages) {
    for (const f of freezeOverDates(html)) {
      if (!winters(f.winter)) continue;
      const rec: IceOnRecord = { lake: l.ref, iceOn: f.date, source: 'Wisconsin SCO freeze-over' };
      out.iceOn.push(rec);
    }
  }
  return out;
}

export async function fetchMadison(dl: Downloader): Promise<{ lake: MadisonLake; html: string }[]> {
  const out: { lake: MadisonLake; html: string }[] = [];
  for (const l of MADISON_LAKES) out.push({ lake: l, html: await dl.text(l.url, { accept: 'text/html' }) });
  return out;
}
