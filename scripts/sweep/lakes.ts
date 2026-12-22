// Sweep: the app's own lake lookup (lakeAt), place search and weather
// (fetchWeather) on more than 100 real water bodies, each with the answer
// Nilas should give. Writes a results table to notes/reliability.md and
// copies the raw answers of every failing point into test fixtures.
//
//   npx vite-node scripts/sweep/lakes.ts
//   npx vite-node scripts/sweep/lakes.ts -- --today 2026-12-22 --offline
//   npx vite-node scripts/sweep/lakes.ts -- --only superior,taupo --retry-failed
//
// --today D        the date the estimate is for (default: today in UTC)
// --offline        use saved answers only; a missing one is an error
// --retry-failed H ask again where the saved answer was a timeout, a network
//                  error, HTTP 429 or a 5xx, for hosts containing H (a comma
//                  list of texts is allowed; 'all': any host)
// --only a,b       run these points only (slugs from points.ts)
// --no-write       print the table; write no notes, results or fixtures
//
// Every raw answer is saved under scripts/backtest/cache/sweep/ and replayed
// on the next run, so a second run sends no requests. Live requests identify
// as nilas-backtest and go to Nominatim and to Photon at most once a second.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  OtherWaterError, clearLakeCache, lakeAt, searchPlaces, type FlowingWater, type Place, type SeaWater,
} from '../../src/core/lake';
import { pointInRing } from '../../src/core/lake/geo';
import { nominatimGate } from '../../src/core/lake/http';
import type { DayWeather, Lake } from '../../src/core/types';
import { APP_WEATHER, createWeather, isWeatherError, seasonStart } from '../../src/core/weather';
import { addDays } from '../../src/core/weather/dates';
import {
  cellInLake, checkWeather, distanceKm, gridCell, judgeLake, judgeSearch, localDate, reverseSaid,
  type GridCell, type LakeOutcome, type WeatherCheck,
} from './classify';
import { createSweepFetch, type Exchange } from './net';
import { POINTS, type SweepPoint } from './points';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CACHE_DIR = join(ROOT, 'scripts', 'backtest', 'cache', 'sweep');
const TIMINGS_FILE = join(CACHE_DIR, 'timings.json');
const NOTES_FILE = join(ROOT, 'notes', 'reliability.md');
const LAKE_FIXTURES = join(ROOT, 'tests', 'lake', 'fixtures', 'sweep');
const WEATHER_FIXTURES = join(ROOT, 'tests', 'weather', 'fixtures', 'sweep');
/** Same as FORECAST_DAYS in src/app/ui/flow.ts. */
const FORECAST_DAYS = 7;
const START = '<!-- sweep:start -->';
const END = '<!-- sweep:end -->';

const { values: args } = parseArgs({
  options: {
    today: { type: 'string' },
    offline: { type: 'boolean', default: false },
    'retry-failed': { type: 'string' },
    only: { type: 'string' },
    'no-write': { type: 'boolean', default: false },
  },
  allowPositionals: true,
});

const today = args.today ?? new Date().toISOString().slice(0, 10);
const nowMs = Date.parse(`${today}T12:00:00Z`);
if (!Number.isFinite(nowMs)) throw new Error(`--today ${today} is not a YYYY-MM-DD date`);

const retry = args['retry-failed'];
const net = createSweepFetch({
  dir: CACHE_DIR,
  offline: args.offline,
  retryFailed: retry === undefined
    ? undefined
    : retry === 'all' ? () => true : (host) => retry.split(',').some((h) => h !== '' && host.includes(h)),
});
globalThis.fetch = net.fetch as typeof fetch;
// The sweep's own fetch spaces live Nominatim requests 1.1 s apart, and
// saved answers need no spacing, so the app's gate is switched off here.
nominatimGate.gapMs = 0;
// The app's limits (10 s per request, retries, 20 s in all), so the sweep measures what a person gets.
const weather = createWeather({ fetch: (url, init) => net.fetch(url, init), now: () => nowMs, storage: null, ...APP_WEATHER });

// ---------------------------------------------------------------- timings

/** Wall times measured when every request of a step went to the network. */
type Timings = Record<string, { lookupMs?: number; searchMs?: number; weatherMs?: number; on?: string }>;

async function loadTimings(): Promise<Timings> {
  try {
    return JSON.parse(await readFile(TIMINGS_FILE, 'utf8')) as Timings;
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------- one point

interface Row {
  point: SweepPoint;
  lake: Lake | null;
  lakeError: string | null;
  /** Set when lakeAt answered that the point is on flowing water. */
  river: FlowingWater | null;
  /** Set when lakeAt answered that the point is on salt or tidal water. */
  sea: SeaWater | null;
  outcome: LakeOutcome;
  /** What Nominatim's reverse lookup named at the point. */
  said: string;
  /** Which request supplied the lake. */
  via: string;
  lookupMs: number | null;
  lookupRequests: number;
  search: {
    top: Place | null;
    inList: boolean;
    picked: Lake | null;
    outcome: string;
    ms: number | null;
    /** Whether the sweep point lies inside the outline the search opened: a check on the point itself. */
    pointInside: boolean | null;
  } | null;
  from: string;
  to: string;
  weatherError: string | null;
  weatherMs: number | null;
  archiveCell: GridCell | null;
  forecastCell: GridCell | null;
  cellInLake: boolean | null;
  lakeToday: string | null;
  check: WeatherCheck;
  exchanges: { lake: Exchange[]; search: Exchange[]; weather: Exchange[] };
}

const allLive = (xs: Exchange[]) => xs.length > 0 && xs.every((x) => !x.fromCache);
const parse = (x: Exchange | undefined): unknown => {
  try {
    return x?.saved.text ? JSON.parse(x.saved.text) : null;
  } catch {
    return null;
  }
};

function viaOf(lake: Lake | null, xs: Exchange[]): string {
  if (!lake) return '';
  const m = /^osm:(way|relation)\/(\d+)$/.exec(lake.id);
  for (const x of xs) {
    const body = parse(x);
    const list = Array.isArray(body) ? body : [body];
    const hit = m && list.some((b) => b && typeof b === 'object' && (b as { osm_id?: number }).osm_id === Number(m[2]));
    if (x.host.startsWith('nominatim') && hit) return x.saved.url.includes('/reverse') ? 'reverse' : 'lookup';
    if (/overpass|mail\.ru/.test(x.host) && x.saved.outcome === 'answer' && x.saved.status === 200) return 'overpass';
  }
  return '?';
}

async function runPoint(p: SweepPoint, timings: Timings): Promise<Row> {
  // ---- lake under the point, as a tap on the map
  clearLakeCache();
  let mark = net.log.length;
  let t0 = Date.now();
  let lake: Lake | null = null;
  let lakeError: string | null = null;
  let river: FlowingWater | null = null;
  let sea: SeaWater | null = null;
  try {
    // saved: false so the demo lakes are looked up live, like any other point.
    lake = await lakeAt(p.at, undefined, { saved: false });
  } catch (e) {
    if (e instanceof OtherWaterError && e.kind === 'sea') sea = e.water as SeaWater;
    else if (e instanceof OtherWaterError) river = e.water as FlowingWater;
    else lakeError = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
  const lookupWall = Date.now() - t0;
  const lakeX = net.log.slice(mark);
  const t = (timings[p.slug] ??= {});
  if (allLive(lakeX)) t.lookupMs = lookupWall;
  const outcome = judgeLake(p.expect, p.name, lake, lakeError !== null, river ? 'river' : sea ? 'sea' : null);
  const reverse = lakeX.find((x) => x.saved.url.includes('/reverse') && x.host.startsWith('nominatim'));

  // ---- search by name and open the top result, as a person would
  let search: Row['search'] = null;
  mark = net.log.length;
  if (p.query) {
    t0 = Date.now();
    let places: Place[] = [];
    let searchError = '';
    try {
      places = await searchPlaces(p.query);
    } catch (e) {
      searchError = e instanceof Error ? e.message : String(e);
    }
    const top = places[0] ?? null;
    const inList = places.some((pl) => p.name?.test(pl.label));
    let picked: Lake | null = null;
    if (top) {
      clearLakeCache();
      try {
        picked = await lakeAt(top.center, undefined, top.osmId ? { osmId: top.osmId, saved: false } : { saved: false });
      } catch {
        picked = null;
      }
    }
    const so = judgeSearch(top, picked, p.name, searchError !== '', p.at);
    const searchWall = Date.now() - t0;
    const sx = net.log.slice(mark);
    if (allLive(sx)) t.searchMs = searchWall;
    const pointInside = picked && picked.ring.length >= 3 ? pointInRing(p.at, picked.ring) : null;
    search = { top, inList, picked, outcome: so, ms: t.searchMs ?? null, pointInside };
  }
  const searchX = net.log.slice(mark);

  // ---- weather at the point, as the app asks for it
  mark = net.log.length;
  const from = seasonStart(p.at, today);
  const to = addDays(today, FORECAST_DAYS);
  let days: DayWeather[] | null = null;
  let weatherError: string | null = null;
  t0 = Date.now();
  try {
    days = await weather.fetchWeather(p.at, from, to);
  } catch (e) {
    weatherError = isWeatherError(e) ? `${e.kind}${e.status ? ` ${e.status}` : ''}${e.detail ? `: ${e.detail}` : ''}` : String(e);
  }
  const weatherWall = Date.now() - t0;
  const wx = net.log.slice(mark);
  if (allLive(wx)) t.weatherMs = weatherWall;
  if (allLive(lakeX) || allLive(wx)) t.on = today;
  const archiveX = wx.find((x) => x.host.startsWith('archive-api'));
  const forecastX = wx.find((x) => x.host === 'api.open-meteo.com');
  const archiveCell = gridCell(parse(archiveX));
  const forecastCell = gridCell(parse(forecastX));
  const offsetCell = forecastCell ?? archiveCell;
  const fetchedAt = forecastX ? Date.parse(forecastX.saved.fetchedAt) : NaN;
  const lakeToday = Number.isFinite(fetchedAt) ? localDate(fetchedAt, offsetCell?.utcOffsetS ?? null) : null;
  const check = checkWeather(days, from, to, today, [archiveCell, forecastCell], p.at, lakeToday);

  return {
    point: p,
    lake,
    lakeError,
    river,
    sea,
    outcome,
    said: !reverse ? '' : reverse.saved.outcome === 'answer' ? reverseSaid(parse(reverse)) : `no answer (${reverse.saved.outcome} after ${reverse.saved.ms} ms)`,
    via: viaOf(lake, lakeX),
    lookupMs: t.lookupMs ?? null,
    lookupRequests: lakeX.length,
    search,
    from,
    to,
    weatherError,
    weatherMs: t.weatherMs ?? null,
    archiveCell,
    forecastCell,
    cellInLake: cellInLake(archiveCell, lake),
    lakeToday,
    check,
    exchanges: { lake: lakeX, search: searchX, weather: wx },
  };
}

// ---------------------------------------------------------------- report

const fmt = (n: number | null | undefined, d = 0) => (n === null || n === undefined ? '' : n.toFixed(d));
const esc = (s: string) => s.replace(/\|/g, '\\|');
const km = (r: Row, c: GridCell | null) => (c ? distanceKm(r.point.at, c).toFixed(1) : '');
const offsetH = (c: GridCell | null) => (c?.utcOffsetS === null || c?.utcOffsetS === undefined ? '' : String(c.utcOffsetS / 3600));

function riverCell(f: FlowingWater): string {
  const how = f.evidence === 'area' ? 'inside its outline' : `line ${f.distanceM} m away`;
  return `river: ${esc(f.name ?? '(no name)')} (${f.type}, ${how}${f.sure === false ? ', not sure' : ''})`;
}

function seaCell(w: SeaWater): string {
  const h = w.elevationM === undefined ? '' : `, ground ${w.elevationM} m`;
  return `sea: ${esc(w.name ?? '(no name)')} (${w.type}, ${w.evidence}${h})`;
}

function foundCell(r: Row): string {
  if (r.river) return riverCell(r.river);
  if (r.sea) return seaCell(r.sea);
  if (r.lakeError) return `error`;
  if (!r.lake) return 'none';
  return `${esc(r.lake.name ?? '(no name)')} (${r.lake.id.replace('osm:', '')}, ${r.lake.areaKm2.toFixed(r.lake.areaKm2 < 10 ? 2 : 0)} km²)`;
}

function expectCell(p: SweepPoint): string {
  if (p.expect === 'lake') return `lake ${esc(p.name?.source ?? '')}`;
  return p.expect;
}

function searchCell(r: Row): string {
  const s = r.search;
  if (!s) return '';
  const top = s.top ? `${esc(s.top.label)} [${s.top.kind}]` : '';
  return `${s.outcome}${top ? `: ${top}` : ''}`;
}

function table(rows: Row[]): string {
  const head = [
    '#', 'place', 'expected', 'found', 'lake result', 'Nominatim reverse said', 'via', 'lookup ms', 'req',
    'search top result', 'point inside search outline', 'search ms', 'weather ms', 'cell km (arch/fc)', 'cell elev m (arch/fc)', 'cell in lake',
    'days / expected', 'snow-depth nulls', 'today row', 'UTC offset h', 'weather issues',
  ];
  const lines = [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`];
  rows.forEach((r, i) => {
    const c = r.check;
    lines.push(`| ${[
      i + 1,
      `${esc(r.point.label)} (${r.point.at.lat}, ${r.point.at.lon})`,
      expectCell(r.point),
      foundCell(r),
      r.outcome,
      esc(r.said),
      r.via,
      fmt(r.lookupMs),
      r.lookupRequests,
      searchCell(r),
      r.search?.pointInside === null || r.search?.pointInside === undefined ? '' : r.search.pointInside ? 'yes' : 'no',
      fmt(r.search?.ms),
      fmt(r.weatherMs),
      `${km(r, r.archiveCell)} / ${km(r, r.forecastCell)}`,
      `${fmt(r.archiveCell?.elevationM)} / ${fmt(r.forecastCell?.elevationM)}`,
      r.cellInLake === null ? '' : r.cellInLake ? 'yes' : 'no',
      `${c.dayCount} / ${c.expectedDays}`,
      c.snowDepthNulls,
      c.todaySource ?? 'missing',
      offsetH(r.forecastCell ?? r.archiveCell),
      r.weatherError ? `weather-error (${esc(r.weatherError)})` : c.issues.join(', '),
    ].join(' | ')} |`);
  });
  return lines.join('\n');
}

const pct = (a: number[]): string => {
  if (a.length === 0) return 'n/a';
  const s = [...a].sort((x, y) => x - y);
  const q = (f: number) => s[Math.min(s.length - 1, Math.floor(f * s.length))];
  return `median ${q(0.5)} ms, 90th percentile ${q(0.9)} ms, max ${s[s.length - 1]} ms (n=${s.length})`;
};

function failures(rows: Row[]): string {
  const out: string[] = [];
  const group = (title: string, list: Row[], line: (r: Row) => string) => {
    out.push(`### ${title} (${list.length})`, '');
    if (list.length === 0) out.push('None.');
    for (const r of list) out.push(`- ${line(r)}`);
    out.push('');
  };
  const by = (o: LakeOutcome) => rows.filter((r) => r.outcome === o);
  const name = (r: Row) => `${r.point.label} (${r.point.at.lat}, ${r.point.at.lon})`;
  group('Lake lookup: a different water body than expected', by('wrong-water'), (r) =>
    `${name(r)}: found ${foundCell(r)} via ${r.via}; expected ${expectCell(r.point)}. Nominatim reverse said ${r.said || 'nothing'}.`);
  group('Lake lookup: no lake where there is one', by('miss'), (r) =>
    `${name(r)}: Nominatim reverse said ${r.said || 'nothing'}; ${r.lookupRequests} requests.`);
  group('Lake lookup: flowing water returned as a lake', by('river-as-lake'), (r) => `${name(r)}: found ${foundCell(r)} via ${r.via}.`);
  group('Lake lookup: salt or tidal water returned as a lake', by('salt-as-lake'), (r) => `${name(r)}: found ${foundCell(r)} via ${r.via}.`);
  group('Lake lookup: a lake returned for land', by('land-as-lake'), (r) => `${name(r)}: found ${foundCell(r)} via ${r.via}.`);
  group('Lake lookup: river or sea refused, but the person is told only "no lake"', by('no-reason'), (r) =>
    `${name(r)} (expected ${r.point.expect}): Nominatim reverse said ${r.said || 'nothing'}.`);
  const asSea = rows.filter((r) => r.outcome.endsWith('-as-sea'));
  group('Lake lookup: a lake, river or land point answered as salt water', asSea, (r) =>
    `${name(r)} (expected ${r.point.expect}): ${foundCell(r)}; Nominatim reverse said ${r.said || 'nothing'}.`);
  group('Lake lookup: salt or tidal water answered as salt water (pass)', rows.filter((r) => r.sea && r.outcome === 'pass'), (r) =>
    `${name(r)}: ${foundCell(r)}.`);
  const asRiver = rows.filter((r) => r.outcome.endsWith('-as-river'));
  group('Lake lookup: a lake, land or sea point answered as flowing water', asRiver, (r) =>
    `${name(r)} (expected ${r.point.expect}): ${foundCell(r)}; Nominatim reverse said ${r.said || 'nothing'}.`);
  group('Lake lookup: flowing water answered as flowing water (pass)', rows.filter((r) => r.river && r.outcome === 'pass'), (r) =>
    `${name(r)}: ${foundCell(r)}.`);
  const errs = by('error');
  group('Lake lookup on a lake: an error instead of the lake', errs.filter((r) => r.point.expect === 'lake'), (r) =>
    `${name(r)}: Nominatim reverse said ${r.said || 'nothing'}; point inside the outline found by name: ${r.search?.pointInside === true ? 'yes' : r.search?.pointInside === false ? 'no' : 'unknown'}; ${r.lakeError}`);
  group('Lake lookup on a river, the sea or land: an error instead of the reason', errs.filter((r) => r.point.expect !== 'lake'), (r) =>
    `${name(r)} (expected ${r.point.expect}): Nominatim reverse said ${r.said || 'nothing'}; ${r.lakeError}`);
  const sFail = rows.filter((r) => r.search && r.search.outcome !== 'pass');
  group('Search by name, top result opened: not the expected lake', sFail, (r) =>
    `"${r.point.query}": ${searchCell(r)}${r.search?.picked ? `; opened ${esc(r.search.picked.name ?? '(no name)')} (${r.search.picked.id})` : ''}; expected lake in list: ${r.search?.inList ? 'yes' : 'no'}.`);
  const issue = (k: string) => rows.filter((r) => r.check.issues.includes(k as never));
  group('Weather: request failed', issue('weather-error'), (r) => `${name(r)}: ${r.weatherError}`);
  group(`Weather: grid cell more than 10 km from the point`, issue('far-cell'), (r) =>
    `${name(r)}: archive cell ${km(r, r.archiveCell)} km away at ${fmt(r.archiveCell?.elevationM)} m, forecast cell ${km(r, r.forecastCell)} km at ${fmt(r.forecastCell?.elevationM)} m${r.lake ? ` (lake ${r.lake.areaKm2.toFixed(0)} km²)` : ''}.`);
  group('Weather: fewer days than the season needs', issue('short-run'), (r) =>
    `${name(r)}: ${r.check.dayCount} of ${r.check.expectedDays} days, ${r.check.firstDay} to ${r.check.lastDay}, asked ${r.from} to ${r.to}.`);
  group('Weather: first day after the season start', issue('late-start'), (r) => `${name(r)}: first day ${r.check.firstDay}, season start ${r.from}.`);
  group('Weather: no row for today', issue('no-today'), (r) => `${name(r)}: last day ${r.check.lastDay}.`);
  group('Weather: days with no snow depth', issue('snow-nulls'), (r) =>
    `${name(r)}: ${r.check.snowDepthNulls} of ${r.check.dayCount} days (raw nulls archive ${r.archiveCell?.nulls.snow_depth_mean ?? '?'}, forecast ${r.forecastCell?.nulls.snow_depth_mean ?? '?'}).`);
  group('Weather: the lake\'s own date differed from the date Nilas used, when fetched', issue('date-shift'), (r) =>
    `${name(r)}: lake date ${r.lakeToday}, Nilas used ${today}, UTC offset ${offsetH(r.forecastCell ?? r.archiveCell)} h.`);
  return out.join('\n');
}

function summary(rows: Row[], live: number, cached: number, wallS: number): string {
  const count = (f: (r: Row) => boolean) => rows.filter(f).length;
  const outcomes = [
    'pass', 'wrong-water', 'miss', 'river-as-lake', 'salt-as-lake', 'land-as-lake', 'no-reason',
    'lake-as-river', 'land-as-river', 'sea-as-river', 'lake-as-sea', 'river-as-sea', 'land-as-sea', 'error',
  ] as const;
  const kinds = ['lake', 'river', 'sea', 'land'] as const;
  const lines = [
    `Run for ${today}: ${rows.length} points (${kinds.map((k) => `${count((r) => r.point.expect === k)} ${k}`).join(', ')}).`,
    `This run sent ${live} requests to the network and answered ${cached} from saved answers in ${wallS.toFixed(0)} s.`,
    '',
    `Lake lookup results: ${outcomes.map((o) => `${o} ${count((r) => r.outcome === o)}`).join(', ')}.`,
    `Search by name (${count((r) => !!r.search)} lakes): pass ${count((r) => r.search?.outcome === 'pass')}, other ${count((r) => !!r.search && r.search.outcome !== 'pass')}.`,
    `Lookup time, measured on the live run: ${pct(rows.map((r) => r.lookupMs).filter((x): x is number => x !== null))}.`,
    `Search time, measured on the live run: ${pct(rows.map((r) => r.search?.ms ?? null).filter((x): x is number => x !== null))}.`,
    `Weather time, measured on the live run: ${pct(rows.map((r) => r.weatherMs).filter((x): x is number => x !== null))}.`,
  ];
  return lines.join('\n');
}

// ---------------------------------------------------------------- fixtures

interface FixtureRequest { method: string; url: string; body?: string; outcome: string; status?: number; text?: string }

const strip = (xs: Exchange[]): FixtureRequest[] =>
  xs.map(({ saved: s }) => ({
    method: s.method, url: s.url, ...(s.body ? { body: s.body } : {}), outcome: s.outcome,
    ...(s.status === undefined ? {} : { status: s.status }), ...(s.text === undefined ? {} : { text: s.text }),
  }));

/** Saved answers bigger than this are left out of fixtures (bytes). */
const MAX_FIXTURE_BYTES = 400_000;

/**
 * Copies the raw answers of failing points into test fixtures: the tap
 * lookup if it failed, the search if it failed, the weather answers if any
 * weather check flagged them. A part bigger than MAX_FIXTURE_BYTES is left
 * out and named in `leftOut`.
 */
async function writeFixtures(rows: Row[]): Promise<{ written: string[]; leftOut: string[] }> {
  const written: string[] = [];
  const leftOut: string[] = [];
  await rm(LAKE_FIXTURES, { recursive: true, force: true });
  await rm(WEATHER_FIXTURES, { recursive: true, force: true });
  await mkdir(LAKE_FIXTURES, { recursive: true });
  await mkdir(WEATHER_FIXTURES, { recursive: true });
  const fits = (slug: string, part: string, xs: Exchange[]): FixtureRequest[] | null => {
    const reqs = strip(xs);
    const bytes = JSON.stringify(reqs).length;
    if (bytes <= MAX_FIXTURE_BYTES) return reqs;
    leftOut.push(`${slug} (${part}, ${Math.round(bytes / 1000)} kB)`);
    return null;
  };
  for (const r of rows) {
    const p = r.point;
    // River and sea points are kept even when they pass, so the replay test holds those answers.
    const keepTap = r.outcome !== 'pass' || p.expect === 'river' || p.expect === 'sea';
    const lake = keepTap ? fits(p.slug, 'tap', r.exchanges.lake) : null;
    const search = r.search && r.search.outcome !== 'pass' ? fits(p.slug, 'search', r.exchanges.search) : null;
    if (lake || search) {
      const fx = {
        slug: p.slug, label: p.label, at: p.at, expect: p.expect, name: p.name?.source ?? null, query: p.query ?? null,
        recordedFor: today,
        outcome: lake ? r.outcome : null,
        found: lake && r.lake ? { id: r.lake.id, name: r.lake.name } : null,
        searchOutcome: search ? r.search!.outcome : null,
        lake, search,
      };
      await writeFile(join(LAKE_FIXTURES, `${p.slug}.json`), JSON.stringify(fx));
      written.push(`tests/lake/fixtures/sweep/${p.slug}.json`);
    }
    if (r.check.issues.length > 0) {
      const fx = { slug: p.slug, label: p.label, at: p.at, from: r.from, to: r.to, today, issues: r.check.issues, weather: strip(r.exchanges.weather) };
      await writeFile(join(WEATHER_FIXTURES, `${p.slug}.json`), JSON.stringify(fx));
      written.push(`tests/weather/fixtures/sweep/${p.slug}.json`);
    }
  }
  return { written, leftOut };
}

async function writeNotes(section: string): Promise<void> {
  const block = `${START}\n${section}\n${END}`;
  let text = existsSync(NOTES_FILE) ? await readFile(NOTES_FILE, 'utf8') : '# Reliability\n\n';
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  text = a >= 0 && b > a ? text.slice(0, a) + block + text.slice(b + END.length) : `${text.trimEnd()}\n\n${block}\n`;
  await writeFile(NOTES_FILE, text);
}

// ---------------------------------------------------------------- main

async function main(): Promise<void> {
  const only = args.only ? new Set(args.only.split(',').map((s) => s.trim())) : null;
  const points = only ? POINTS.filter((p) => only.has(p.slug)) : POINTS;
  const slugs = new Set<string>();
  for (const p of POINTS) {
    if (slugs.has(p.slug)) throw new Error(`duplicate slug ${p.slug}`);
    slugs.add(p.slug);
  }
  const timings = await loadTimings();
  const t0 = Date.now();
  const rows: Row[] = [];
  for (const p of points) {
    const r = await runPoint(p, timings);
    rows.push(r);
    console.log(`${String(rows.length).padStart(3)} ${p.slug.padEnd(20)} ${r.outcome.padEnd(13)} ${(r.search?.outcome ?? '').padEnd(14)} ${foundCell(r)} | ${r.weatherError ?? r.check.issues.join(',')}`);
  }
  const wallS = (Date.now() - t0) / 1000;
  const live = net.liveCount();
  const cached = net.log.length - live;
  const head = summary(rows, live, cached, wallS);
  console.log(`\n${head}`);
  if (args['no-write']) {
    console.log(`\n${table(rows)}`);
    return;
  }
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(TIMINGS_FILE, JSON.stringify(timings, null, 1));
  if (only) {
    console.log('--only: notes and fixtures not written');
    return;
  }
  const { written: fixtures, leftOut } = await writeFixtures(rows);
  const results = rows.map((r) => ({
    slug: r.point.slug, expect: r.point.expect, outcome: r.outcome, found: r.lake ? { id: r.lake.id, name: r.lake.name, areaKm2: r.lake.areaKm2 } : null,
    said: r.said, via: r.via, lookupMs: r.lookupMs, search: r.search ? { outcome: r.search.outcome, top: r.search.top?.label ?? null, kind: r.search.top?.kind ?? null, ms: r.search.ms, pointInside: r.search.pointInside } : null,
    weatherMs: r.weatherMs, weatherError: r.weatherError, archiveCell: r.archiveCell, forecastCell: r.forecastCell, cellInLake: r.cellInLake,
    lakeToday: r.lakeToday, check: r.check,
  }));
  await writeFile(join(CACHE_DIR, `results-${today}.json`), JSON.stringify({ today, live, cached, wallS, results }, null, 1));
  const section = [
    `## Sweep of ${rows.length} water bodies (scripts/sweep/lakes.ts)`,
    '',
    'Each point is a tap on the map: lakeAt at the point, then fetchWeather at the same point from the season start (1 September north, 1 March south) to 7 days past today, as the app asks. Lakes with a search text are also searched by name, and the top result is opened with its OpenStreetMap id, as a person picking the first result would. Times are wall times from the run that sent every request of that step to the network, including the 1.1 s spacing between Nominatim requests. "cell km" is the distance from the point to the Open-Meteo grid cell that answered (archive / forecast); "cell in lake" says whether the archive cell lies inside the found outline. "today row" is the source of the row for the estimate date.',
    '',
    head,
    '',
    `Fixtures written for failing points: ${fixtures.length} files under tests/lake/fixtures/sweep/ and tests/weather/fixtures/sweep/.` +
      (leftOut.length ? ` Left out for size (over ${MAX_FIXTURE_BYTES / 1000} kB): ${leftOut.join(', ')}.` : ''),
    '',
    '### Results',
    '',
    table(rows),
    '',
    '## Failures by class',
    '',
    failures(rows),
  ].join('\n');
  await writeNotes(section);
  console.log(`\nwrote ${NOTES_FILE}, ${fixtures.length} fixtures`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
