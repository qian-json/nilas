// Judging one sweep point: the lake answer against the expected one, and
// what the weather answers say about the grid cell, the days and the snow.
import type { DayWeather, Lake, LatLon } from '../../src/core/types';
import { pointInRing } from '../../src/core/lake/geo';
import type { ExpectKind } from './points';

/**
 * pass             the expected answer
 * wrong-water      a different water body than the expected lake
 * miss             no lake where a lake was expected
 * river-as-lake    flowing water returned as a lake
 * salt-as-lake     salt or tidal water returned as a lake
 * land-as-lake     a lake returned for a point on land
 * no-reason        no lake for a river or the sea, which is right, but the
 *                  person is told only that there is no lake here
 * lake-as-river    a lake point answered as flowing water
 * land-as-river    a land point answered as flowing water
 * sea-as-river     a sea point answered as flowing water
 * lake-as-sea      a lake point answered as salt water
 * river-as-sea     a river point answered as salt water
 * land-as-sea      a land point answered as salt water
 * error            lakeAt threw a failure
 *
 * A river or sea answer (lakeAt threw an OtherWaterError with kind 'river'
 * or 'sea') is passed as `refusal`; it passes on a point of that kind.
 */
export type LakeOutcome =
  | 'pass' | 'wrong-water' | 'miss' | 'river-as-lake' | 'salt-as-lake' | 'land-as-lake' | 'no-reason'
  | 'lake-as-river' | 'land-as-river' | 'sea-as-river' | 'lake-as-sea' | 'river-as-sea' | 'land-as-sea' | 'error';

export function judgeLake(
  expect: ExpectKind,
  name: RegExp | undefined,
  lake: Lake | null,
  threw: boolean,
  refusal: 'river' | 'sea' | null = null,
): LakeOutcome {
  if (refusal === 'river') return expect === 'river' ? 'pass' : `${expect}-as-river`;
  if (refusal === 'sea') return expect === 'sea' ? 'pass' : `${expect as 'lake' | 'river' | 'land'}-as-sea`;
  if (threw) return 'error';
  if (expect === 'lake') {
    if (!lake) return 'miss';
    return name && !name.test(lake.name ?? '') ? 'wrong-water' : 'pass';
  }
  if (expect === 'land') return lake ? 'land-as-lake' : 'pass';
  if (expect === 'river') return lake ? 'river-as-lake' : 'no-reason';
  return lake ? 'salt-as-lake' : 'no-reason';
}

/** Place kinds a person would read as a lake in the search list. */
const WATER_PLACE = new Set(['lake', 'pond', 'reservoir', 'water', 'bay']);

/**
 * The search check: the top result of a search by name, opened as the app
 * opens it. 'pass', 'no-results', 'error', 'top is <kind>' (a river, road or
 * town listed first), 'miss' (the top result opened to no lake),
 * 'wrong-water', or 'same name, elsewhere' (a lake of that name far from the
 * one meant).
 */
export function judgeSearch(
  top: { kind: string } | null,
  picked: Lake | null,
  name: RegExp | undefined,
  threw: boolean,
  at?: LatLon,
): string {
  if (!top) return threw ? 'error' : 'no-results';
  if (!WATER_PLACE.has(top.kind)) return `top is ${top.kind}`;
  if (!picked) return 'miss';
  if (name && !name.test(picked.name ?? '')) return 'wrong-water';
  if (at && farFrom(at, picked)) return 'same name, elsewhere';
  return 'pass';
}

/** Farther than this from every outline point, a lake is not the one meant (km). */
export const ELSEWHERE_KM = 25;

/** True if `at` is outside the lake's outline and more than ELSEWHERE_KM from it. */
function farFrom(at: LatLon, lake: Lake): boolean {
  if (lake.ring.length < 3) return distanceKm(at, lake.center) > ELSEWHERE_KM;
  if (pointInRing(at, lake.ring)) return false;
  return lake.ring.every((q) => distanceKm(at, q) > ELSEWHERE_KM);
}

const R_KM = 6371.0088;

export function distanceKm(a: LatLon, b: LatLon): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The parts of an Open-Meteo answer the sweep reports on. */
export interface GridCell {
  lat: number;
  lon: number;
  elevationM: number | null;
  utcOffsetS: number | null;
  timezone: string | null;
  /** Rows per daily column, and nulls in each. */
  rows: number;
  nulls: Record<string, number>;
}

export function gridCell(body: unknown): GridCell | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (typeof b.latitude !== 'number' || typeof b.longitude !== 'number') return null;
  const daily = (b.daily ?? {}) as Record<string, unknown>;
  const time = Array.isArray(daily.time) ? daily.time : [];
  const nulls: Record<string, number> = {};
  for (const [k, v] of Object.entries(daily)) {
    if (k === 'time' || !Array.isArray(v)) continue;
    nulls[k] = v.filter((x) => x === null).length;
  }
  return {
    lat: b.latitude,
    lon: b.longitude,
    elevationM: typeof b.elevation === 'number' ? b.elevation : null,
    utcOffsetS: typeof b.utc_offset_seconds === 'number' ? b.utc_offset_seconds : null,
    timezone: typeof b.timezone === 'string' ? b.timezone : null,
    rows: time.length,
    nulls,
  };
}

/** Grid cells farther than this from the asked point are reported (km). */
export const FAR_CELL_KM = 10;

/**
 * Weather-side problems for one point.
 *
 * far-cell       Open-Meteo's grid cell is more than FAR_CELL_KM from the point
 * short-run      fewer days than the season start to today plus the forecast
 * late-start     the first day is after the season start
 * no-today       no row for today
 * snow-nulls     days with no snow depth (the model then has no snow to insulate)
 * date-shift     at the time of the sweep, the lake's own date differs from the date Nilas used
 * weather-error  fetchWeather threw
 */
export type WeatherIssue = 'far-cell' | 'short-run' | 'late-start' | 'no-today' | 'snow-nulls' | 'date-shift' | 'weather-error';

export interface WeatherCheck {
  dayCount: number;
  expectedDays: number;
  firstDay: string | null;
  lastDay: string | null;
  snowDepthNulls: number;
  todaySource: DayWeather['source'] | null;
  issues: WeatherIssue[];
}

export function checkWeather(
  days: DayWeather[] | null,
  from: string,
  to: string,
  today: string,
  cells: (GridCell | null)[],
  at: LatLon,
  lakeLocalToday: string | null,
): WeatherCheck {
  const expectedDays = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  const issues: WeatherIssue[] = [];
  if (!days) {
    return { dayCount: 0, expectedDays, firstDay: null, lastDay: null, snowDepthNulls: 0, todaySource: null, issues: ['weather-error'] };
  }
  const todayRow = days.find((d) => d.date === today) ?? null;
  const snowDepthNulls = days.filter((d) => d.snowDepthCm === null).length;
  if (cells.some((c) => c && distanceKm(at, c) > FAR_CELL_KM)) issues.push('far-cell');
  if (days.length < expectedDays) issues.push('short-run');
  if (days.length > 0 && days[0].date > from) issues.push('late-start');
  if (!todayRow) issues.push('no-today');
  if (snowDepthNulls > 0) issues.push('snow-nulls');
  if (lakeLocalToday && lakeLocalToday !== today) issues.push('date-shift');
  return {
    dayCount: days.length,
    expectedDays,
    firstDay: days[0]?.date ?? null,
    lastDay: days[days.length - 1]?.date ?? null,
    snowDepthNulls,
    todaySource: todayRow?.source ?? null,
    issues,
  };
}

/** The lake's own calendar date at `nowMs`, from Open-Meteo's UTC offset. */
export function localDate(nowMs: number, utcOffsetS: number | null): string | null {
  if (utcOffsetS === null) return null;
  return new Date(nowMs + utcOffsetS * 1000).toISOString().slice(0, 10);
}

/** True if the grid cell lies inside the lake outline (an outline must be known). */
export function cellInLake(cell: GridCell | null, lake: Lake | null): boolean | null {
  if (!cell || !lake || lake.ring.length < 3) return null;
  return pointInRing({ lat: cell.lat, lon: cell.lon }, lake.ring);
}

/** What a Nominatim reverse answer named at the point, for the report. */
export function reverseSaid(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const b = body as Record<string, unknown>;
  if (typeof b.error === 'string') return `error: ${b.error}`;
  const tag = `${String(b.category ?? '?')}=${String(b.type ?? '?')}`;
  const name = typeof b.name === 'string' && b.name ? ` "${b.name}"` : '';
  return `${tag}${name}`;
}
