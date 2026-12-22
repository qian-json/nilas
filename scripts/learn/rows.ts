// Turns measured records plus a season's weather and physics story into training rows.
import {
  ICE_ON_FEATURES,
  THICKNESS_FEATURES,
  iceOnFeatures,
  seasonFeatures,
  type IceOnFeatures,
  type ThicknessFeatures,
} from '../../src/core/ice/learned/features';
import type { DayWeather, IceStory } from '../../src/core/types';
import { seasonStart } from '../../src/core/weather';
import type { IceOnRecord, LakeRef, ThicknessRecord } from '../backtest/types';

/** What one run of the physics model left behind: the inputs and the story. */
export interface SeasonRun {
  lake: LakeRef;
  weather: DayWeather[];
  story: IceStory;
}

/** The fields every row carries besides its features. */
export const META_COLUMNS = ['lakeId', 'lakeName', 'region', 'source', 'season', 'lat', 'lon', 'depthClass', 'areaKm2'] as const;

export interface ThicknessRow {
  meta: Record<(typeof META_COLUMNS)[number], string | number>;
  date: string;
  measuredCm: number;
  features: ThicknessFeatures | null;
}

export interface IceOnRow {
  meta: Record<(typeof META_COLUMNS)[number], string | number>;
  observed: string;
  observedDay: number;
  physEarly: string | null;
  physLikely: string | null;
  physLate: string | null;
  features: IceOnFeatures | null;
}

/** "2016-09-01" becomes "2016-17". */
export function seasonLabel(start: string): string {
  const y = Number(start.slice(0, 4));
  return start.slice(5, 7) === '09' ? `${y}-${String((y + 1) % 100).padStart(2, '0')}` : `${y}`;
}

/** The key the backtest harness uses to group a lake's records into one run. */
export function runKey(lake: LakeRef, seasonStartDate: string): string {
  return `${lake.id}@${lake.center.lat.toFixed(3)},${lake.center.lon.toFixed(3)}/${lake.depthClass}#${seasonStartDate}`;
}

/** The meta columns of a row for `lake` in the season starting `season`. */
export function metaOf(lake: LakeRef, source: string, season: string) {
  return {
    lakeId: lake.id,
    lakeName: lake.name ?? '',
    region: lake.region ?? '',
    source,
    season: seasonLabel(season),
    lat: lake.center.lat,
    lon: lake.center.lon,
    depthClass: lake.depthClass,
    areaKm2: lake.areaKm2,
  };
}

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** Builds rows for every record. A record whose run is missing gets null features. */
export function buildRows(
  thickness: ThicknessRecord[],
  iceOn: IceOnRecord[],
  runs: Map<string, SeasonRun>,
): { thickness: ThicknessRow[]; iceOn: IceOnRow[] } {
  const featureCache = new Map<string, Map<string, ThicknessFeatures>>();
  const byDate = (key: string, run: SeasonRun) => {
    let m = featureCache.get(key);
    if (!m) {
      const rows = seasonFeatures(run.weather, run.lake, run.story);
      m = new Map(run.story.days.map((d, i) => [d.date, rows[i]]));
      featureCache.set(key, m);
    }
    return m;
  };

  const tRows = thickness.map((rec): ThicknessRow => {
    const season = seasonStart(rec.lake.center, rec.date);
    const key = runKey(rec.lake, season);
    const run = runs.get(key);
    return {
      meta: metaOf(rec.lake, rec.source, season),
      date: rec.date,
      measuredCm: rec.iceCm,
      features: run ? (byDate(key, run).get(rec.date) ?? null) : null,
    };
  });

  const oRows = iceOn.map((rec): IceOnRow => {
    const season = seasonStart(rec.lake.center, rec.iceOn);
    const run = runs.get(runKey(rec.lake, season));
    const fu = run?.story.freezeUp ?? { early: null, likely: null, late: null };
    return {
      meta: metaOf(rec.lake, rec.source, season),
      observed: rec.iceOn,
      observedDay: daysBetween(season, rec.iceOn),
      physEarly: fu.early,
      physLikely: fu.likely,
      physLate: fu.late,
      features: run ? iceOnFeatures(run.weather, run.lake, run.story) : null,
    };
  });

  return { thickness: tRows, iceOn: oRows };
}

function cell(v: string | number | null): string {
  if (v === null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** One CSV line; cells with a comma, quote or line break are quoted. */
export const line = (cells: (string | number | null)[]) => cells.map(cell).join(',');

/** CSV with a header. Missing features are empty cells. */
export function thicknessCsv(rows: ThicknessRow[]): string {
  const head = [...META_COLUMNS, 'date', 'measuredCm', ...THICKNESS_FEATURES];
  const body = rows.map((r) =>
    line([...META_COLUMNS.map((c) => r.meta[c]), r.date, r.measuredCm, ...THICKNESS_FEATURES.map((f) => r.features?.[f] ?? null)]),
  );
  return [line(head), ...body].join('\n') + '\n';
}

export function iceOnCsv(rows: IceOnRow[]): string {
  const head = [...META_COLUMNS, 'observed', 'observedDay', 'physEarly', 'physLikely', 'physLate', ...ICE_ON_FEATURES];
  const body = rows.map((r) =>
    line([
      ...META_COLUMNS.map((c) => r.meta[c]),
      r.observed,
      r.observedDay,
      r.physEarly,
      r.physLikely,
      r.physLate,
      ...ICE_ON_FEATURES.map((f) => r.features?.[f] ?? null),
    ]),
  );
  return [line(head), ...body].join('\n') + '\n';
}
