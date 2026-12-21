// CSV adapter: one row per measurement, columns mapped by name or by function.
import { readFile } from 'node:fs/promises';
import type { DepthClass } from '../../src/core/types';
import type { IceOnRecord, LakeRef, RecordAdapter, RecordSet, ThicknessRecord } from './types';

export type Row = Record<string, string>;
export interface CsvTable { header: string[]; rows: { line: number; row: Row }[] }

/**
 * Parses CSV text with a header row. Handles quotes, doubled quotes, CRLF and a BOM.
 * Lines starting with '#' and blank lines are skipped.
 */
export function parseCsv(text: string): CsvTable {
  const src = text.replace(/^\uFEFF/, '');
  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  let atRowStart = true;

  const endRow = () => {
    cells.push(cell);
    const blank = cells.length === 1 && cells[0].trim() === '';
    if (!blank) records.push({ line: startLine, cells });
    cells = [];
    cell = '';
    atRowStart = true;
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (atRowStart) {
      startLine = line;
      atRowStart = false;
      if (ch === '#') {
        while (i < src.length && src[i] !== '\n') i++;
        line++;
        atRowStart = true;
        continue;
      }
    }
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n') {
      endRow();
      line++;
    } else if (ch !== '\r') cell += ch;
  }
  if (!atRowStart || cell !== '' || cells.length > 0) endRow();

  if (records.length === 0) return { header: [], rows: [] };
  const header = records[0].cells.map((h) => h.trim());
  const rows = records.slice(1).map(({ line: l, cells: c }) => {
    const row: Row = {};
    header.forEach((h, j) => (row[h] = (c[j] ?? '').trim()));
    return { line: l, row };
  });
  return { header, rows };
}

/** A column name, or a function that reads the row. Undefined means "not in this file". */
export type Getter = string | ((row: Row) => string | undefined);

export interface CsvColumns {
  lakeId?: Getter;
  lakeName?: Getter;
  lat?: Getter;
  lon?: Getter;
  depthClass?: Getter;
  areaKm2?: Getter;
  /** Measurement date for thickness rows. */
  date?: Getter;
  iceCm?: Getter;
  iceOn?: Getter;
}

export interface LakeDefaults {
  name: string;
  lat: number;
  lon: number;
  depthClass: DepthClass;
  areaKm2: number;
}

export type PresetName = 'plain' | 'eccc' | 'liag';

export interface CsvAdapterOptions {
  /** Label used in reports. Defaults to the path. */
  name?: string;
  path?: string;
  text?: string;
  preset?: PresetName;
  /** Merged over the preset's columns. */
  columns?: CsvColumns;
  /** Fills fields the file lacks, for every row. */
  defaults?: Partial<LakeDefaults>;
  /** Per-lake fill, keyed by lake id. Wins over defaults, loses to the row's own columns. */
  lakes?: Record<string, Partial<LakeDefaults>>;
  /** Cell values that mean "missing". */
  missing?: string[];
  /** Returns a reason to skip the row, or null to keep it. */
  filter?: (row: Row) => string | null;
}

const DEFAULT_MISSING = ['', '-999', '-999.0', 'NA', 'N/A', 'NaN', 'null'];

/** Rough area when only the depth class is known. */
const AREA_FOR: Record<DepthClass, number> = { pond: 0.05, small: 2, large: 50 };

const ymd = (y?: string, m?: string, d?: string): string | undefined => {
  const [Y, M, D] = [y, m, d].map((v) => Number(v));
  if (![Y, M, D].every((n) => Number.isInteger(n) && n > 0)) return undefined;
  return `${String(Y).padStart(4, '0')}-${String(M).padStart(2, '0')}-${String(D).padStart(2, '0')}`;
};

export const PRESETS: Record<PresetName, { columns: CsvColumns; filter?: (row: Row) => string | null }> = {
  plain: {
    columns: {
      lakeId: 'lake_id',
      lakeName: 'lake_name',
      lat: 'lat',
      lon: 'lon',
      depthClass: 'depth_class',
      areaKm2: 'area_km2',
      date: 'date',
      iceCm: 'ice_cm',
      iceOn: 'ice_on',
    },
  },
  // Environment Canada lake ice thickness archive: one station per file, no coordinates.
  eccc: {
    columns: { lakeId: 'station_id', lakeName: 'station_name', date: 'date', iceCm: 'ice_cm' },
  },
  // NSIDC G01377 Global Lake and River Ice Phenology: one row per lake-season.
  liag: {
    columns: {
      lakeId: 'lakecode',
      lakeName: 'lakename',
      lat: 'latitude',
      lon: 'longitude',
      iceOn: (r) => ymd(r.iceon_year, r.iceon_month, r.iceon_day),
    },
    filter: (r) => {
      if (r.lakeorriver && r.lakeorriver !== 'L') return 'river, not a lake';
      if (r.froze === 'N') return 'did not freeze that season';
      return null;
    },
  },
};

const DEPTH: readonly string[] = ['pond', 'small', 'large'];

export function normalizeDate(s: string | undefined): string | null {
  if (!s) return null;
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s.trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Turns a parsed table into records. Pure; the adapter below adds file reading. */
export function rowsToRecords(table: CsvTable, opts: CsvAdapterOptions): RecordSet {
  const source = opts.name ?? opts.path ?? 'csv';
  const preset = opts.preset ? PRESETS[opts.preset] : PRESETS.plain;
  const cols: CsvColumns = { ...preset.columns, ...opts.columns };
  const filter = opts.filter ?? preset.filter;
  const missing = new Set(opts.missing ?? DEFAULT_MISSING);
  const out: RecordSet = { thickness: [], iceOn: [], skipped: [] };

  for (const { line, row } of table.rows) {
    const get = (g: Getter | undefined): string | undefined => {
      if (g === undefined) return undefined;
      const v = typeof g === 'string' ? row[g] : g(row);
      if (v === undefined) return undefined;
      const t = v.trim();
      return missing.has(t) ? undefined : t;
    };
    const num = (g: Getter | undefined): number | undefined => {
      const v = get(g);
      if (v === undefined) return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const skip = (reason: string) => out.skipped.push({ source, line, reason });

    const why = filter?.(row) ?? null;
    if (why) {
      skip(why);
      continue;
    }

    const rawLat = num(cols.lat);
    const rawLon = num(cols.lon);
    const id = get(cols.lakeId) ?? (rawLat !== undefined && rawLon !== undefined ? `${rawLat},${rawLon}` : undefined);
    const fill: Partial<LakeDefaults> = { ...opts.defaults, ...(id !== undefined ? opts.lakes?.[id] : undefined) };

    const lat = rawLat ?? fill.lat;
    const lon = rawLon ?? fill.lon;
    if (lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      skip('no usable coordinates');
      continue;
    }
    const depthRaw = get(cols.depthClass)?.toLowerCase() ?? fill.depthClass;
    if (!depthRaw || !DEPTH.includes(depthRaw)) {
      skip(depthRaw ? `unknown depth class "${depthRaw}"` : 'no depth class');
      continue;
    }
    const depthClass = depthRaw as DepthClass;
    const area = num(cols.areaKm2) ?? fill.areaKm2;
    const lake: LakeRef = {
      id: id ?? `${lat},${lon}`,
      name: get(cols.lakeName) ?? fill.name ?? null,
      center: { lat, lon },
      depthClass,
      areaKm2: area !== undefined && area > 0 ? area : AREA_FOR[depthClass],
    };

    let used = false;
    const iceCm = num(cols.iceCm);
    const date = normalizeDate(get(cols.date));
    if (iceCm !== undefined) {
      if (!date) skip('thickness without a valid date');
      else if (iceCm < 0) skip('negative thickness');
      else {
        const rec: ThicknessRecord = { lake, date, iceCm, source };
        out.thickness.push(rec);
      }
      used = true;
    }
    const iceOnRaw = get(cols.iceOn);
    if (iceOnRaw !== undefined) {
      const iceOn = normalizeDate(iceOnRaw);
      if (!iceOn) skip(`bad ice-on date "${iceOnRaw}"`);
      else {
        const rec: IceOnRecord = { lake, iceOn, source };
        out.iceOn.push(rec);
      }
      used = true;
    }
    if (!used) skip('no thickness or ice-on value');
  }
  return out;
}

export function csvAdapter(opts: CsvAdapterOptions): RecordAdapter {
  if (opts.text === undefined && opts.path === undefined) throw new Error('csvAdapter needs text or path');
  return {
    name: opts.name ?? opts.path ?? 'csv',
    async load() {
      const text = opts.text ?? (await readFile(opts.path!, 'utf8'));
      return rowsToRecords(parseCsv(text), opts);
    },
  };
}
