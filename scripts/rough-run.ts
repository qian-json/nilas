// Rough run: the real lake lookup, the real weather and growIce for a set of
// northern lakes, this season up to today. Prints a Markdown table and a list
// of results that look impossible. Changes nothing in the app.
//
//   npx vite-node scripts/rough-run.ts
//   npx vite-node scripts/rough-run.ts -- --today 2026-12-21 --json /path/out.json
//
// Every request goes out at least 1.1 s after the one before it (Nominatim's
// usage policy asks for at most one request a second).
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { growIce, verdictFor } from '../src/core/ice';
import { THRESHOLDS_CM } from '../src/core/ice/params';
import { lakeAt, roughLake, searchPlaces } from '../src/core/lake';
import type { DayWeather, IceStory, Lake, LatLon } from '../src/core/types';
import { fetchWeather, seasonStart } from '../src/core/weather';
import { DEMO_LAKES } from '../src/app/ui/demo';

const GAP_MS = 1100;
const USER_AGENT = 'Nilas-rough-run/0.1 (lake ice estimate test script)';
/** Same as FORECAST_DAYS in src/app/ui/flow.ts: the app asks for a week past today. */
const FORECAST_DAYS = 7;

interface Target {
  name: string;
  /** Points tried in order; the first one on mapped still water wins. */
  points: LatLon[];
  /** Search text if no point hits a lake. */
  query: string;
  /** A lake where ice by late December would be impossible. */
  warm?: boolean;
  /** A lake that should have ice by late December. */
  expectIce?: boolean;
}

export const TARGETS: Target[] = [
  { name: 'Lake Mendota, WI', query: 'Lake Mendota', points: [{ lat: 43.105, lon: -89.42 }] },
  { name: 'Mille Lacs, MN', query: 'Mille Lacs Lake', points: [{ lat: 46.24, lon: -93.65 }] },
  {
    name: 'Lake Itasca, MN',
    query: 'Lake Itasca',
    points: [{ lat: 47.225, lon: -95.197 }, { lat: 47.215, lon: -95.205 }, { lat: 47.235, lon: -95.205 }],
  },
  { name: 'Lake of the Woods, MN/ON', query: 'Lake of the Woods', points: [{ lat: 49.2, lon: -94.85 }, { lat: 49.1, lon: -94.9 }] },
  {
    name: 'Lake Champlain, VT',
    query: 'Lake Champlain',
    points: [{ lat: 44.53, lon: -73.34 }, { lat: 44.45, lon: -73.33 }, { lat: 44.4, lon: -73.35 }],
  },
  { name: 'Lake Simcoe, ON', query: 'Lake Simcoe', points: [{ lat: 44.4, lon: -79.35 }, { lat: 44.43, lon: -79.4 }] },
  { name: 'Lac Saint-Jean, QC', query: 'Lac Saint-Jean', points: [{ lat: 48.58, lon: -72.05 }, { lat: 48.6, lon: -72.1 }] },
  {
    name: 'Great Slave Lake at Yellowknife, NT',
    query: 'Great Slave Lake',
    expectIce: true,
    points: [{ lat: 62.43, lon: -114.33 }, { lat: 62.4, lon: -114.34 }, { lat: 62.2, lon: -114.6 }],
  },
  { name: 'Lake Winnipeg, MB', query: 'Lake Winnipeg', points: [{ lat: 50.75, lon: -96.85 }, { lat: 51.0, lon: -96.8 }] },
  {
    name: 'Powderhorn Lake (pond), Minneapolis, MN',
    query: 'Powderhorn Lake Minneapolis',
    points: [{ lat: 44.9406, lon: -93.2617 }, { lat: 44.9695, lon: -93.2834 }],
  },
  // Control: a warm lake that must never show ice.
  { name: 'Lake Okeechobee, FL (warm control)', query: 'Lake Okeechobee', warm: true, points: [{ lat: 26.95, lon: -80.8 }] },
];

/** Extra lakes tried as demo picks (--set candidates). */
export const CANDIDATES: Target[] = [
  { name: 'Lake Wingra, WI', query: 'Lake Wingra', points: [{ lat: 43.053, lon: -89.418 }] },
  { name: 'Shagawa Lake, Ely, MN', query: 'Shagawa Lake', points: [{ lat: 47.915, lon: -91.865 }] },
  { name: 'Lake Bemidji, MN', query: 'Lake Bemidji', points: [{ lat: 47.49, lon: -94.865 }] },
  { name: 'Frame Lake, Yellowknife, NT', query: 'Frame Lake Yellowknife', expectIce: true, points: [{ lat: 62.454, lon: -114.39 }] },
  { name: 'Great Slave Lake, Yellowknife Bay, NT', query: 'Great Slave Lake', expectIce: true, points: [{ lat: 62.43, lon: -114.33 }] },
];

// ---------------------------------------------------------------- throttle

let last = 0;
let chain: Promise<void> = Promise.resolve();
export const requestLog: { host: string; ms: number }[] = [];

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Wraps fetch so requests leave one at a time, GAP_MS apart, with a User-Agent. */
function installThrottle(): void {
  const real = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const turn = chain.then(async () => {
      const gap = last + GAP_MS - Date.now();
      if (gap > 0) await wait(gap);
      last = Date.now();
      requestLog.push({ host: new URL(url).host, ms: last });
    });
    chain = turn.catch(() => {});
    return turn.then(() => {
      const headers = new Headers(init?.headers);
      headers.set('User-Agent', USER_AGENT);
      return real(input, { ...init, headers });
    });
  };
}

// ---------------------------------------------------------------- one lake

interface Found {
  lake: Lake;
  via: string;
}

async function findLake(t: Target): Promise<Found | null> {
  for (const p of t.points) {
    const lake = await lakeAt(p).catch(() => null);
    if (lake) return { lake, via: `point ${p.lat}, ${p.lon}` };
  }
  const places = await searchPlaces(t.query).catch(() => []);
  const water = places.find((p) => ['lake', 'pond', 'reservoir', 'water'].includes(p.kind));
  if (!water) return null;
  const lake = await lakeAt(water.center).catch(() => null);
  if (lake) return { lake, via: `search centre ${water.center.lat}, ${water.center.lon}` };
  return { lake: roughLake(water), via: 'search result, no outline (roughLake)' };
}

function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export interface Row {
  name: string;
  via: string;
  osmName: string | null;
  osmId: string;
  center: LatLon;
  areaKm2: number;
  depthClass: string;
  weatherDays: number;
  firstDay: string;
  lastDay: string;
  lastArchiveDay: string | null;
  fddSinceStart: number;
  mean14: number;
  freezeUp: IceStory['freezeUp'];
  todayDate: string | null;
  band: { low: number; mid: number; high: number } | null;
  whiteIceCm: number | null;
  snowOnTopCm: number | null;
  maxMidCm: number;
  verdict: string;
  /** Verdict of each day from the story's "today" to the last forecast day. */
  ahead: string;
  problems: string[];
}

const CODE: Record<string, string> = { 'open-water': 'O', 'not-yet': 'N', 'maybe-drill': 'M' };

const r1 = (n: number) => Math.round(n * 10) / 10;

function checks(t: Target, w: DayWeather[], s: IceStory, today: string): string[] {
  const out: string[] = [];
  for (const d of s.days) {
    const nums = [d.ice.low, d.ice.mid, d.ice.high, d.whiteIceCm, d.snowOnTopCm];
    if (nums.some((n) => !Number.isFinite(n))) out.push(`non-finite number on ${d.date}`);
    if (nums.some((n) => n < 0)) out.push(`negative value on ${d.date}`);
    if (d.whiteIceCm > d.ice.mid + 0.05) out.push(`white ice above total on ${d.date}`);
  }
  for (const x of w) {
    if (![x.tMean, x.tMin, x.tMax].every(Number.isFinite)) out.push(`non-finite temperature on ${x.date}`);
  }
  if (s.today && s.today.date !== today) out.push(`"today" is ${s.today.date}, not ${today}`);
  if (!s.today) out.push('no "today" day in the story');
  const iced = s.days.some((d) => d.ice.high > 0);
  if (t.warm && iced) out.push('ice at a warm lake');
  if (t.expectIce && !(s.today && s.today.ice.mid > 0)) out.push('no ice today where ice is expected by late December');
  if (s.freezeUp.early && s.freezeUp.late && s.freezeUp.early > s.freezeUp.late) out.push('early freeze-up after late');
  const fdd = w.filter((x) => x.date <= today).reduce((a, x) => a + Math.max(0, -x.tMean), 0);
  if (fdd > 300 && !(s.today && s.today.ice.mid > 0)) out.push(`no ice today after ${Math.round(fdd)} °C·days of frost`);
  return out;
}

async function runOne(t: Target, today: string): Promise<Row | { name: string; error: string }> {
  const found = await findLake(t);
  if (!found) return { name: t.name, error: 'no lake found at any point or by search' };
  const { lake, via } = found;
  const from = seasonStart(lake.center, today);
  const weather = await fetchWeather(lake.center, from, addDays(today, FORECAST_DAYS));
  const story = growIce(weather, lake, today);
  const past = weather.filter((x) => x.date <= today);
  const last14 = past.slice(-14);
  const archive = weather.filter((x) => x.source === 'archive');
  return {
    name: t.name,
    via,
    osmName: lake.name,
    osmId: lake.id,
    center: { lat: Math.round(lake.center.lat * 1000) / 1000, lon: Math.round(lake.center.lon * 1000) / 1000 },
    areaKm2: lake.areaKm2,
    depthClass: lake.depthClass,
    weatherDays: weather.length,
    firstDay: weather[0]?.date ?? '',
    lastDay: weather[weather.length - 1]?.date ?? '',
    lastArchiveDay: archive.length ? archive[archive.length - 1].date : null,
    fddSinceStart: r1(past.reduce((a, x) => a + Math.max(0, -x.tMean), 0)),
    mean14: r1(last14.reduce((a, x) => a + x.tMean, 0) / Math.max(1, last14.length)),
    freezeUp: story.freezeUp,
    todayDate: story.today?.date ?? null,
    band: story.today ? story.today.ice : null,
    whiteIceCm: story.today?.whiteIceCm ?? null,
    snowOnTopCm: story.today?.snowOnTopCm ?? null,
    maxMidCm: r1(Math.max(0, ...story.days.filter((d) => d.date <= today).map((d) => d.ice.mid))),
    verdict: story.verdict,
    ahead: story.days
      .filter((d) => !story.today || d.date >= story.today.date)
      .map((d) => CODE[verdictFor(d.ice)])
      .join(''),
    problems: checks(t, weather, story, today),
  };
}

// ---------------------------------------------------------------- output

const short = (d: string | null) => (d ? d.slice(5) : '-');

function area(a: number): string {
  if (a >= 100) return String(Math.round(a));
  if (a >= 1) return a.toFixed(1);
  return a.toFixed(3);
}

export function table(rows: Row[]): string {
  const head =
    '| Lake | OSM name | Class | Area km² | Freeze-up early / likely / late | "Today" used | Band today low / mid / high cm | Verdict | Verdicts ahead | FDD since 1 Sep | Mean last 14 d °C |';
  const sep = '|' + ' --- |'.repeat(11);
  const lines = rows.map((r) =>
    [
      r.name,
      r.osmName ?? '(none)',
      r.depthClass,
      area(r.areaKm2),
      `${short(r.freezeUp.early)} / ${short(r.freezeUp.likely)} / ${short(r.freezeUp.late)}`,
      short(r.todayDate),
      r.band ? `${r.band.low} / ${r.band.mid} / ${r.band.high}` : '-',
      r.verdict,
      r.ahead,
      String(r.fddSinceStart),
      String(r.mean14),
    ].join(' | '),
  );
  return [head, sep, ...lines.map((l) => `| ${l} |`)].join('\n');
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      today: { type: 'string', default: '2026-12-21' },
      json: { type: 'string' },
      demo: { type: 'boolean', default: true },
      set: { type: 'string', default: 'main' },
      only: { type: 'string' },
    },
    allowPositionals: true,
    allowNegative: true,
  });
  const today = values.today!;
  installThrottle();

  const pool = values.set === 'candidates' ? CANDIDATES : values.set === 'all' ? [...TARGETS, ...CANDIDATES] : TARGETS;
  const targets = values.only ? pool.filter((t) => t.name.toLowerCase().includes(values.only!.toLowerCase())) : pool;
  const rows: Row[] = [];
  const failed: { name: string; error: string }[] = [];
  for (const t of targets) {
    process.stderr.write(`${t.name} ... `);
    try {
      const r = await runOne(t, today);
      if ('error' in r) failed.push(r);
      else rows.push(r);
      process.stderr.write(`${'error' in r ? r.error : `${r.depthClass}, ${r.verdict}`}\n`);
    } catch (e) {
      failed.push({ name: t.name, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) });
      process.stderr.write(`failed: ${String(e)}\n`);
    }
  }

  // Do the demo points sit on mapped water?
  const demo: { name: string; at: LatLon; lake: string | null; areaKm2: number | null }[] = [];
  if (values.demo) {
    for (const d of DEMO_LAKES) {
      const lake = await lakeAt(d.at).catch(() => null);
      demo.push({ name: d.name, at: d.at, lake: lake ? `${lake.name ?? '(no name)'} ${lake.id}` : null, areaKm2: lake?.areaKm2 ?? null });
    }
  }

  console.log(`# Rough run, today = ${today}\n`);
  console.log(table(rows));
  console.log('\nVerdicts ahead: one letter a day from the "today" used to the last forecast day. O open water, N not yet, M maybe, drill and measure.');
  console.log('\n## Lookup and weather details\n');
  for (const r of rows) {
    console.log(
      `- ${r.name}: ${r.via}; ${r.osmId}; centre ${r.center.lat}, ${r.center.lon}; weather ${r.firstDay}..${r.lastDay} (${r.weatherDays} d, last archive day ${r.lastArchiveDay ?? 'none'}); white ice ${r.whiteIceCm ?? '-'} cm, snow on top ${r.snowOnTopCm ?? '-'} cm; season max mid ${r.maxMidCm} cm`,
    );
  }
  console.log('\n## Checks\n');
  for (const r of rows) for (const p of r.problems) console.log(`- ${r.name}: ${p}`);
  for (const f of failed) console.log(`- ${f.name}: FAILED: ${f.error}`);
  if (demo.length) {
    console.log('\n## Demo points\n');
    for (const d of demo) console.log(`- ${d.name} (${d.at.lat}, ${d.at.lon}): ${d.lake ?? 'NOT ON MAPPED WATER'}${d.areaKm2 !== null ? `, ${area(d.areaKm2)} km²` : ''}`);
  }
  const hosts = new Map<string, number>();
  for (const q of requestLog) hosts.set(q.host, (hosts.get(q.host) ?? 0) + 1);
  const gaps = requestLog.slice(1).map((q, i) => q.ms - requestLog[i].ms);
  console.log(`\nRequests: ${[...hosts].map(([h, n]) => `${h} ${n}`).join(', ')}; smallest gap ${gaps.length ? Math.min(...gaps) : '-'} ms.`);
  console.log(`Walk threshold used by the verdict: ${THRESHOLDS_CM.walk} cm on the low end.`);

  if (values.json) await writeFile(values.json, JSON.stringify({ today, rows, failed, demo }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
