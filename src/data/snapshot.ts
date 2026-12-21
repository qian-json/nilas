// Saved copies of the demo lakes: the outline and the season's weather, written
// by scripts/snapshot.ts. The app uses a copy when the live lookup or weather fails,
// and the home page grows its decorative ice from the Frame Lake copy.
// The weather is stored one column per field to keep the files small.
import { thinRing } from '../core/lake/geo';
import type { DayWeather, DepthClass, Lake, LatLon } from '../core/types';

export const SNAPSHOT_VERSION = 1;

export interface SnapshotFile {
  v: number;
  /** The demo lake's name, as in src/app/ui/demo.ts. */
  name: string;
  /** The day the copy was saved, YYYY-MM-DD (UTC). */
  savedOn: string;
  /** When the copy was saved, ISO 8601. */
  savedAt: string;
  /** The demo point the weather was asked for. */
  at: LatLon;
  lake: {
    id: string;
    name: string | null;
    center: LatLon;
    areaKm2: number;
    depthClass: DepthClass;
    /** [lat, lon] pairs, at most MAX_RING_POINTS. */
    ring: [number, number][];
  };
  weather: {
    /** Date of the first value; one value per day after it, no gaps. */
    from: string;
    /** First date whose row came from the forecast API, or null if none did. */
    forecastFrom: string | null;
    tMean: number[];
    tMin: number[];
    tMax: number[];
    snowfallCm: number[];
    snowDepthCm: (number | null)[];
  };
}

export interface Snapshot {
  name: string;
  savedOn: string;
  at: LatLon;
  lake: Lake;
  weather: DayWeather[];
}

export const MAX_RING_POINTS = 300;

const DAY_MS = 86_400_000;
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const round = (n: number, dp: number) => {
  const k = 10 ** dp;
  return Math.round(n * k) / k;
};

/** Packs a lake and its weather for a JSON file. Throws if the weather has a gap. */
export function encodeSnapshot(s: Snapshot, savedAt: string): SnapshotFile {
  const w = s.weather;
  if (w.length === 0) throw new Error(`${s.name}: no weather to save`);
  for (let i = 1; i < w.length; i++) {
    if (w[i].date !== addDays(w[0].date, i)) throw new Error(`${s.name}: weather is not one row per day at ${w[i].date}`);
  }
  const ring = s.lake.ring.length > MAX_RING_POINTS ? thinRing(s.lake.ring, MAX_RING_POINTS) : s.lake.ring;
  const p = (x: LatLon): LatLon => ({ lat: round(x.lat, 5), lon: round(x.lon, 5) });
  return {
    v: SNAPSHOT_VERSION,
    name: s.name,
    savedOn: s.savedOn,
    savedAt,
    at: p(s.at),
    lake: {
      id: s.lake.id,
      name: s.lake.name,
      center: p(s.lake.center),
      areaKm2: round(s.lake.areaKm2, 3),
      depthClass: s.lake.depthClass,
      ring: ring.map((q) => [round(q.lat, 5), round(q.lon, 5)]),
    },
    weather: {
      from: w[0].date,
      forecastFrom: w.find((d) => d.source === 'forecast')?.date ?? null,
      tMean: w.map((d) => round(d.tMean, 1)),
      tMin: w.map((d) => round(d.tMin, 1)),
      tMax: w.map((d) => round(d.tMax, 1)),
      snowfallCm: w.map((d) => round(d.snowfallCm, 2)),
      snowDepthCm: w.map((d) => (d.snowDepthCm === null ? null : round(d.snowDepthCm, 1))),
    },
  };
}

/** Unpacks a saved file. Throws on a file this version cannot read. */
export function decodeSnapshot(f: SnapshotFile): Snapshot {
  if (f.v !== SNAPSHOT_VERSION) throw new Error(`Snapshot version ${f.v} is not ${SNAPSHOT_VERSION}`);
  const w = f.weather;
  const n = w.tMean.length;
  if ([w.tMin, w.tMax, w.snowfallCm, w.snowDepthCm].some((col) => col.length !== n)) {
    throw new Error(`${f.name}: weather columns differ in length`);
  }
  const weather: DayWeather[] = [];
  for (let i = 0; i < n; i++) {
    const date = addDays(w.from, i);
    weather.push({
      date,
      tMean: w.tMean[i],
      tMin: w.tMin[i],
      tMax: w.tMax[i],
      snowfallCm: w.snowfallCm[i],
      snowDepthCm: w.snowDepthCm[i],
      source: w.forecastFrom !== null && date >= w.forecastFrom ? 'forecast' : 'archive',
    });
  }
  return {
    name: f.name,
    savedOn: f.savedOn,
    at: { ...f.at },
    lake: {
      id: f.lake.id,
      name: f.lake.name,
      center: { ...f.lake.center },
      ring: f.lake.ring.map(([lat, lon]) => ({ lat, lon })),
      areaKm2: f.lake.areaKm2,
      depthClass: f.lake.depthClass,
    },
    weather,
  };
}
