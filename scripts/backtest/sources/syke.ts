// SYKE (Finnish Environment Institute) lake ice: total ice thickness, freeze-up
// dates and lake areas. Keyless OData. Licence CC BY 4.0 (SYKE general terms).
//   Hydrology API: https://rajapinnat.ymparisto.fi/api/Hydrologiarajapinta/1.1/odata/
//   Lake register: https://rajapinnat.ymparisto.fi/api/jarvirajapinta/1.0/odata/
import { depthClassFor } from '../../../src/core/lake/depth';
import type { IceOnRecord, LakeRef, RecordSet, ThicknessRecord } from '../types';
import type { Downloader } from './http';

export const SYKE_HYDRO = 'https://rajapinnat.ymparisto.fi/api/Hydrologiarajapinta/1.1/odata';
export const SYKE_LAKES = 'https://rajapinnat.ymparisto.fi/api/jarvirajapinta/1.0/odata';

/** Lippu (flag) codes, decoded from SYKE's Lippu table. */
export const SYKE_FLAG = { totalIce: 41, wholeViewFrozen: 29, permanentlyFrozen: 30 } as const;

export interface SykeValue {
  Paikka_Id: number;
  Aika: string;
  Arvo: number | string | null;
  Lippu_Id: number;
}

/** A freeze-up or break-up row: the date is in Arvo, and the flag field is spelled Lippu_id. */
export interface SykeEvent {
  Paikka_Id: number;
  Arvo: string;
  Lippu_id: number;
}

export interface SykeSite {
  Paikka_Id: number;
  Nimi: string;
  KoordLat: string | null;
  KoordLong: string | null;
  Jarvi_Id: number | null;
  JarviNro: string | null;
  JarviNimi: string | null;
}

export interface SykeLake {
  Nro: string;
  Nimi: string;
  /** Surface area, hectares. */
  Vesiala: number | null;
  SyvyysKeski: number | null;
  KoordErLat: string | null;
  KoordErLong: string | null;
}

interface OData<T> {
  value: T[];
  'odata.nextLink'?: string;
}

/** Follows odata.nextLink until the last page. */
export async function allPages<T>(dl: Downloader, url: string, maxPages = 200): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = url;
  for (let i = 0; next && i < maxPages; i++) {
    const page: OData<T> = await dl.json<OData<T>>(next);
    out.push(...page.value);
    next = page['odata.nextLink'];
  }
  return out;
}

const q = (s: string) => encodeURIComponent(s).replace(/'/g, '%27');

export function thicknessUrl(from: string, to: string): string {
  const f = `Lippu_Id eq ${SYKE_FLAG.totalIce} and Aika ge datetime'${from}T00:00:00' and Aika lt datetime'${to}T00:00:00'`;
  return `${SYKE_HYDRO}/Jaanpaksuus?$filter=${q(f)}&$orderby=${q('Paikka_Id,Aika')}`;
}

export function freezeUpUrl(from: string, to: string): string {
  const f = `Lippu_id eq ${SYKE_FLAG.wholeViewFrozen} and Arvo ge datetime'${from}T00:00:00' and Arvo lt datetime'${to}T00:00:00'`;
  return `${SYKE_HYDRO}/JaatJaanlahto?$filter=${q(f)}&$orderby=${q('Paikka_Id,Arvo')}`;
}

export function sitesUrl(ids: number[]): string {
  const f = ids.map((id) => `Paikka_Id eq ${id}`).join(' or ');
  return `${SYKE_HYDRO}/Paikka?$filter=${q(f)}`;
}

export function lakesUrl(nros: string[]): string {
  const f = nros.map((n) => `Nro eq '${n}'`).join(' or ');
  return `${SYKE_LAKES}/Jarvi?$filter=${q(f)}&$select=Nro,Nimi,Vesiala,SyvyysKeski,KoordErLat,KoordErLong`;
}

/**
 * SYKE site coordinates come as "624839" text. Read as DDMMSS this gives
 * 62°48'39" = 62.8108. That reading is an assumption; it agrees with the lake
 * register's decimal centre to within a few km for the sites checked.
 */
export function ddmmss(s: string | null | undefined): number | null {
  const t = (s ?? '').trim();
  if (!/^\d{6}$/.test(t)) return null;
  const d = Number(t.slice(0, 2));
  const m = Number(t.slice(2, 4));
  const sec = Number(t.slice(4, 6));
  if (m >= 60 || sec >= 60) return null;
  return Math.round((d + m / 60 + sec / 3600) * 1e5) / 1e5;
}

const day = (aika: string) => aika.slice(0, 10);
const num = (v: SykeValue['Arvo']): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

export interface SykeRaw {
  thickness: SykeValue[];
  freezeUp: SykeEvent[];
  sites: SykeSite[];
  lakes: SykeLake[];
}

export interface SykeBuildOptions {
  /** Thickness sites to keep, by Paikka_Id. */
  siteIds: number[];
  /** Keep a reading only if it is at least this many days after the last kept one at that site. */
  minGapDays?: number;
  /** Keep readings of 0 cm (open water at the hole). */
  keepZero?: boolean;
  source?: string;
}

const DAY_MS = 86_400_000;
const gapDays = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);

/** The lake each thickness site sits on, with the area from the lake register. */
export function sykeLakeRefs(raw: Pick<SykeRaw, 'sites' | 'lakes'>, siteIds: number[]): Map<number, LakeRef> {
  const lakeByNro = new Map(raw.lakes.map((l) => [l.Nro.trim(), l]));
  const out = new Map<number, LakeRef>();
  for (const id of siteIds) {
    const site = raw.sites.find((s) => s.Paikka_Id === id);
    if (!site) continue;
    const lake = site.JarviNro ? lakeByNro.get(site.JarviNro.trim()) : undefined;
    let lat = ddmmss(site.KoordLat);
    let lon = ddmmss(site.KoordLong);
    let coordNote = 'site coordinates (DDMMSS text, read as degrees-minutes-seconds)';
    if (lat === null || lon === null) {
      lat = lake?.KoordErLat ? Number(lake.KoordErLat) : null;
      lon = lake?.KoordErLong ? Number(lake.KoordErLong) : null;
      coordNote = 'lake register centre (site coordinates missing)';
    }
    if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const areaKm2 = lake?.Vesiala ? lake.Vesiala / 100 : null;
    const area = areaKm2 ?? 2;
    out.set(id, {
      id: `syke:${id}`,
      name: site.JarviNimi ?? site.Nimi,
      center: { lat, lon },
      depthClass: depthClassFor(area),
      areaKm2: area,
      region: 'Finland',
      note:
        `${coordNote}; ` +
        (areaKm2 === null ? 'area unknown, guessed 2 km²' : `area ${areaKm2.toFixed(2)} km² from the SYKE lake register`) +
        (lake?.SyvyysKeski ? `; mean depth ${lake.SyvyysKeski} m` : ''),
    });
  }
  return out;
}

/** Thickness readings and freeze-up dates for the chosen sites. Pure. */
export function sykeRecords(raw: SykeRaw, opts: SykeBuildOptions): RecordSet {
  const source = opts.source ?? 'SYKE';
  const minGap = opts.minGapDays ?? 5;
  const refs = sykeLakeRefs(raw, opts.siteIds);
  const out: RecordSet = { thickness: [], iceOn: [], skipped: [] };

  const bySite = new Map<number, SykeValue[]>();
  for (const v of raw.thickness) {
    if (v.Lippu_Id !== SYKE_FLAG.totalIce || !refs.has(v.Paikka_Id)) continue;
    const list = bySite.get(v.Paikka_Id) ?? [];
    list.push(v);
    bySite.set(v.Paikka_Id, list);
  }
  for (const [id, list] of bySite) {
    const lake = refs.get(id)!;
    list.sort((a, b) => (a.Aika < b.Aika ? -1 : a.Aika > b.Aika ? 1 : 0));
    let lastKept: string | null = null;
    for (const v of list) {
      const cm = num(v.Arvo);
      const date = day(v.Aika);
      if (cm === null || cm < 0) {
        out.skipped.push({ source, line: null, reason: 'no usable thickness value' });
        continue;
      }
      if (cm === 0 && !opts.keepZero) {
        out.skipped.push({ source, line: null, reason: 'reading of 0 cm (open water at the hole)' });
        continue;
      }
      if (lastKept !== null && gapDays(lastKept, date) < minGap) {
        out.skipped.push({ source, line: null, reason: `within ${minGap} days of the previous kept reading` });
        continue;
      }
      lastKept = date;
      const rec: ThicknessRecord = { lake, date, iceCm: cm, source };
      out.thickness.push(rec);
    }
  }

  // Freeze-up: the first "whole view frozen" date of each season on the same lake
  // (matched by lake number), scored against the thickness site's coordinates.
  const siteByPaikka = new Map(raw.sites.map((s) => [s.Paikka_Id, s]));
  const lakeNroOfRef = new Map<string, LakeRef>();
  for (const id of opts.siteIds) {
    const nro = siteByPaikka.get(id)?.JarviNro?.trim();
    const ref = refs.get(id);
    if (nro && ref && !lakeNroOfRef.has(nro)) lakeNroOfRef.set(nro, ref);
  }
  const firstBySeason = new Map<string, { lake: LakeRef; date: string }>();
  for (const v of raw.freezeUp) {
    if (v.Lippu_id !== SYKE_FLAG.wholeViewFrozen || !/^\d{4}-\d{2}-\d{2}/.test(v.Arvo)) continue;
    const nro = siteByPaikka.get(v.Paikka_Id)?.JarviNro?.trim();
    const lake = nro ? lakeNroOfRef.get(nro) : undefined;
    if (!lake) continue;
    const date = v.Arvo.slice(0, 10);
    const season = seasonOf(date);
    const key = `${lake.id}#${season}`;
    const prev = firstBySeason.get(key);
    if (!prev || date < prev.date) firstBySeason.set(key, { lake, date });
  }
  for (const { lake, date } of firstBySeason.values()) {
    const rec: IceOnRecord = { lake, iceOn: date, source: `${source} freeze-up` };
    out.iceOn.push(rec);
  }
  return out;
}

/** Season label "2017-18" for a northern date: September starts a season. */
export function seasonOf(date: string): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const start = m >= 9 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Downloads everything for seasons starting in [fromYear, toYear]. About 20 requests. */
export async function fetchSyke(dl: Downloader, fromYear: number, toYear: number): Promise<SykeRaw> {
  const from = `${fromYear}-08-01`;
  const to = `${toYear + 1}-08-01`;
  const thickness = await allPages<SykeValue>(dl, thicknessUrl(from, to));
  const freezeUp = await allPages<SykeEvent>(dl, freezeUpUrl(from, to));
  const ids = [...new Set([...thickness, ...freezeUp].map((v) => v.Paikka_Id))].sort((a, b) => a - b);
  const sites: SykeSite[] = [];
  for (let i = 0; i < ids.length; i += 10) sites.push(...(await allPages<SykeSite>(dl, sitesUrl(ids.slice(i, i + 10)))));
  const nros = [...new Set(sites.map((s) => s.JarviNro?.trim()).filter((n): n is string => !!n))].sort();
  const lakes: SykeLake[] = [];
  for (let i = 0; i < nros.length; i += 10) lakes.push(...(await allPages<SykeLake>(dl, lakesUrl(nros.slice(i, i + 10)))));
  return { thickness, freezeUp, sites, lakes };
}
