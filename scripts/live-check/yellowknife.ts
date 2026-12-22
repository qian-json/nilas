// Why Nilas showed more ice than the Yellowknife tests: the parts of the
// diagnosis that need no network, and the report section. The CLI that
// gathers the numbers is yellowknife-report.ts.
//   - parseEcccDaily reads an Environment and Climate Change Canada daily file.
//   - withStationSnow puts the station's snowfall and snow on the ground into
//     the weather the model reads, in place of Open-Meteo's.
//   - earlierFreezeUp moves the model's freeze-up earlier (see EARLIER_HOW).
// Both are diagnostic runs only; the app never uses them.
import type { ModelParams } from '../../src/core/ice';
import type { Band, DayWeather, IceStory } from '../../src/core/types';
import type { LookupOut } from './record';
import type { RowResult } from './check';
import { band, cm, day, listWords, result } from './report';
import { daysBetween, scoreOpen, scoreThickness } from './score';
import { CITY_URL, GSSA_TABLES, SHORE_M, STEP_CM, type GssaTable } from './gssa';

export interface StationDay {
  meanC: number | null;
  snowfallCm: number | null;
  snowOnGroundCm: number | null;
}

/** One quoted CSV line, as ECCC writes it ("a","b",""). */
function cells(line: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"]|"")*)"(?:,|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push(m[1].replace(/""/g, '"'));
  return out;
}

const num = (s: string | undefined) => (s === undefined || s.trim() === '' ? null : Number.isFinite(Number(s)) ? Number(s) : null);

/** Daily rows of an ECCC bulk CSV (timeframe=2) by date. Blank cells are null. */
export function parseEcccDaily(csv: string): Map<string, StationDay> {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const head = cells(lines[0] ?? '');
  const at = (name: string) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`ECCC file has no column "${name}"`);
    return i;
  };
  const [d, t, s, g] = [at('Date/Time'), at('Mean Temp (°C)'), at('Total Snow (cm)'), at('Snow on Grnd (cm)')];
  const out = new Map<string, StationDay>();
  for (const line of lines.slice(1)) {
    const c = cells(line);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c[d] ?? '')) continue;
    out.set(c[d], { meanC: num(c[t]), snowfallCm: num(c[s]), snowOnGroundCm: num(c[g]) });
  }
  return out;
}

/** The weather with the station's snowfall and snow depth wherever the station gives them. */
export function withStationSnow(weather: DayWeather[], station: ReadonlyMap<string, StationDay>): DayWeather[] {
  return weather.map((w) => {
    const st = station.get(w.date);
    if (!st) return w;
    return {
      ...w,
      snowfallCm: st.snowfallCm ?? w.snowfallCm,
      snowDepthCm: st.snowOnGroundCm ?? w.snowDepthCm,
    };
  });
}

/** How earlierFreezeUp moved the freeze-up, in words for the report. */
export const EARLIER_HOW = {
  thresholds: 'the freeze-up thresholds of the next smaller size class (small lakes freeze like ponds, large ones like small ones)',
  depth: 'the shallow depth of the size class, the depth of the early run, for all three runs, so each run freezes up as early as the water model allows',
} as const;

/**
 * An earlier freeze-up for a diagnostic run, on either form of the model:
 * a model that freezes on cooling degree days gets the thresholds of the next
 * smaller class; a model that freezes on a water temperature gets the
 * shallow depth of the class for all three runs.
 */
export function earlierFreezeUp(p: ModelParams): { params: ModelParams; how: keyof typeof EARLIER_HOW } {
  const fu = p.freezeUp as unknown as Record<string, Record<string, unknown>>;
  if ('coolingDegreeDays' in fu.small) {
    return { params: { ...p, freezeUp: { pond: p.freezeUp.pond, small: p.freezeUp.pond, large: p.freezeUp.small } }, how: 'thresholds' };
  }
  const shallow = (d: ModelParams['depth']['pond']) => ({ ...d, typical: d.shallow, deep: d.shallow });
  return { params: { ...p, depth: { pond: shallow(p.depth.pond), small: shallow(p.depth.small), large: shallow(p.depth.large) } }, how: 'depth' };
}

// ---------- the report section ----------

export interface CityRowFacts {
  lakeId: string;
  name: string;
  measuredCm: number;
  /** Nilas on 7 Dec, the city page's "as of" day, as the first scoring had it. */
  band: Band;
  result: string;
}

export interface DayRowFacts {
  lakeId: string;
  name: string;
  date: string;
  measuredCm: number;
  sites: string;
  scored: boolean;
  band: Band;
  /** The row's result; for a listed row, what the result would be. */
  result: string;
  dangerous: boolean;
  openMeteoSnowCm: number | null;
  stationSnowCm: number | null;
  /** Snow on the ice in the middle run that day. */
  modelSnowCm: number;
  lowWithStationSnow: number;
  lowWithEarlierFreezeUp: number;
}

export interface OpenRowFacts {
  lakeId: string;
  name: string;
  date: string;
  band: Band;
  result: string;
  dangerous: boolean;
}

export interface LakeFacts {
  lakeId: string;
  name: string;
  depthClass: string;
  areaKm2: number;
  freezeUp: IceStory['freezeUp'];
  /** The lake's readings in the first table (7 and 8 Nov), as text. */
  firstTest: string;
  /** Nilas on 8 Nov. */
  band8Nov: Band;
}

export interface YellowknifeFacts {
  city: CityRowFacts[];
  rows: DayRowFacts[];
  opens: OpenRowFacts[];
  lakes: LakeFacts[];
  lookups: LookupOut[];
  station: { name: string; id: string; url: string };
  /** Wayback snapshots of the city page in 2026, YYYY-MM-DD. */
  citySnapshots: string[];
  snapshotQuery: string;
  /** Which change earlierFreezeUp made. */
  earlierHow: keyof typeof EARLIER_HOW;
  /** Heading of the section; default "Yellowknife". */
  heading?: string;
  /** A paragraph on which model was run, placed under the heading. */
  modelNote?: string;
}

const where = (d: number | 'middle') => (d === 'middle' ? 'middle' : `${d} m`);

/** A lake's readings in one table, as "5 in at 5 m" items. */
export function readingsText(table: GssaTable, lakeId: string): string {
  const rs = table.readings.filter((r) => r.lakeId === lakeId);
  if (!rs.length) return 'not tested';
  return rs.map((r) => `${r.site}: ${r.inches} in at ${where(r.distance)}${r.date !== rs[0].date ? ` (${day(r.date)})` : ''}${r.note ? `, ${r.note}` : ''}`).join('; ');
}

/** The result text a thickness row would get if it were scored. */
export function thicknessResult(date: string, measuredCm: number, b: Band): { text: string; dangerous: boolean } {
  const score = scoreThickness(date, measuredCm, b);
  return { text: result({ status: 'scored', score } as RowResult), dangerous: score.direction === 'dangerous' };
}

export function openResult(date: string, b: Band): { text: string; dangerous: boolean } {
  const score = scoreOpen(date, b);
  return { text: result({ status: 'scored', score } as RowResult), dangerous: score.direction === 'dangerous' };
}

const esc = (s: string) => s.replace(/\|/g, '\\|');
const snow = (n: number | null) => (n === null ? 'no value' : cm(n));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function renderYellowknife(f: YellowknifeFacts): string[] {
  const L: string[] = [];
  const [t1, t2, t3] = GSSA_TABLES;
  const cityDangerous = f.city.filter((r) => r.result.includes('dangerous'));
  const newDangerous = f.rows.filter((r) => r.scored && r.dangerous);
  const listedDangerous = f.rows.filter((r) => !r.scored && r.dangerous);
  const days = [...new Set(t3.readings.filter((r) => r.lakeId).map((r) => r.date))].sort();

  L.push(`## ${f.heading ?? 'Yellowknife'}`);
  L.push('');
  if (f.modelNote) {
    L.push(f.modelNote);
    L.push('');
  }
  L.push(
    `The [City of Yellowknife page](${CITY_URL}) gives every reading "as of" 7 Dec 2026 and no day of measurement. ` +
      `The first scoring used 7 Dec for all ${f.city.length} lakes, and ${cityDangerous.length} of them were below Nilas's low edge. ` +
      `The Great Slave Snowmobile Association, which tests the ice for the city, writes the day of each test in its own table. ` +
      `Cabin Radio published three of these tables as images, sent out on ${listWords([t1, t2, t3].map((t) => `[${day(t.published)}](${t.articleUrl})`))}. ` +
      `The table of ${day(t3.published)} holds the same readings as the city page, site for site. ` +
      `Its dates show that the readings were taken on ${listWords(days.map(day))}, not on 7 Dec.`,
  );
  L.push('');
  L.push(
    `[Wayback snapshots](${f.snapshotQuery}) of the city page in 2026 are from ${listWords(f.citySnapshots.map(day))}; none is from between 12 Oct and 22 Dec, and the snapshot of 12 Oct has no table. ` +
      `The live Cabin Radio pages answer scripts with HTTP 403, so the articles were read from the Internet Archive (each row's note gives the archived URL) and the table images from the Cabin Radio image server.`,
  );
  L.push('');

  // ---- cause, in numbers ----
  const scored = f.rows.filter((r) => r.scored);
  const missLakes = cityDangerous.map((r) => r.lakeId);
  const cleared = missLakes.filter((id) => scored.some((r) => r.lakeId === id) && scored.filter((r) => r.lakeId === id).every((r) => !r.dangerous));
  const gaps = t3.readings.filter((r) => r.lakeId).map((r) => daysBetween(r.date, '2026-12-07'));
  const both = f.rows.filter((r) => r.openMeteoSnowCm !== null && r.stationSnowCm !== null);
  const snowGap = Math.max(0, ...both.map((r) => Math.abs(r.openMeteoSnowCm! - r.stationSnowCm!)));
  const lowShift = Math.max(0, ...f.rows.map((r) => Math.abs(r.lowWithStationSnow - r.band.low)));
  const belowWith = (low: (r: DayRowFacts) => number) => scored.filter((r) => low(r) > r.measuredCm);
  const belowSnow = belowWith((r) => r.lowWithStationSnow);
  const belowFreeze = belowWith((r) => r.lowWithEarlierFreezeUp);
  const raised = scored.filter((r) => r.lowWithEarlierFreezeUp > r.band.low + 0.05).length;
  const lowered = scored.filter((r) => r.lowWithEarlierFreezeUp < r.band.low - 0.05).length;
  const openMisses = f.opens.filter((o) => o.dangerous);
  const iced = t1.readings.filter((r) => r.lakeId && r.inches > 0);
  const icedLakes = [...new Set(iced.map((r) => r.lakeId!))];
  const noIce = f.lakes.filter((l) => !icedLakes.includes(l.lakeId));
  const smallLikely = f.lakes.filter((l) => l.depthClass === 'small' && l.freezeUp.likely).map((l) => l.freezeUp.likely!).sort();
  L.push('### Cause');
  L.push('');
  L.push(
    `- Measuring day. The city's "as of" date is ${Math.min(...gaps)} to ${Math.max(...gaps)} days after the tests. ` +
      `Of the ${missLakes.length} lakes below the low edge on 7 Dec, ${cleared.length} ${cleared.length === 1 ? 'is' : 'are'} inside the band on every day they were measured: ${listWords(cleared.map((id) => f.city.find((c) => c.lakeId === id)!.name))}. ` +
      `On the days measured, ${plural(newDangerous.length, 'scored row')} of ${scored.length} ${newDangerous.length === 1 ? 'is' : 'are'} below the low edge.`,
  );
  L.push(
    `- Snow is not the cause. Open-Meteo's snow depth is within ${cm(snowGap)} of the ECCC station's on every day measured, and the station's snowfall and snow depth move the low edge by at most ${cm(lowShift)}; with them, ${plural(belowSnow.length, 'scored row')} would be below the low edge${belowSnow.length ? `: ${listWords(belowSnow.map((r) => `${r.name} on ${day(r.date)} (low edge ${cm(r.lowWithStationSnow)}, measured ${cm(r.measuredCm)})`))}` : ''}.`,
  );
  L.push(
    `- Freeze-up date. The association found ${Math.min(...iced.map((r) => r.inches))} to ${Math.max(...iced.map((r) => r.inches))} inches of ice within ${Math.max(...iced.map((r) => (r.distance === 'middle' ? 0 : r.distance)))} m of the shore on 7 and 8 Nov at ${plural(icedLakes.length, 'lake')} of ${f.lakes.length}${noIce.length ? `, and none at ${listWords(noIce.map((l) => l.name))}` : ''}, while Nilas's middle track froze the small lakes on ${day(smallLikely[0])} to ${day(smallLikely[smallLikely.length - 1])}. ` +
      `Freezing earlier, with ${EARLIER_HOW[f.earlierHow]}, raises the low edge on ${plural(raised, 'scored row')} and lowers it on ${plural(lowered, 'scored row')}, ` +
      `and gives ${plural(belowFreeze.length, 'scored row')} below the low edge${belowFreeze.length ? `: ${listWords(belowFreeze.map((r) => `${r.name} on ${day(r.date)} (low edge ${cm(r.lowWithEarlierFreezeUp)}, measured ${cm(r.measuredCm)})`))}` : ''}.`,
  );
  const inOrBelow = (low: number, measured: number) => (low <= measured ? 'inside the band' : `still ${cm(low - measured)} below`);
  for (const r of newDangerous) {
    const notes = t3.readings.filter((x) => x.lakeId === r.lakeId && x.date === r.date && x.note).map((x) => `"${x.note}"`);
    L.push(
      `- What is left: ${r.name} on ${day(r.date)}, ${cm(r.band.low - r.measuredCm)} below the low edge (${cm(r.measuredCm)} measured, low edge ${cm(r.band.low)}). ` +
        `The association wrote ${notes.length ? listWords(notes) : 'nothing'} beside the site, and its 6 Dec email to Cabin Radio said the thickness there varied between the spots measured. ` +
        `With station snow the low edge is ${cm(r.lowWithStationSnow)} (${inOrBelow(r.lowWithStationSnow, r.measuredCm)}); with the earlier freeze-up it is ${cm(r.lowWithEarlierFreezeUp)} (${inOrBelow(r.lowWithEarlierFreezeUp, r.measuredCm)}). The step of the reading is ${STEP_CM.toFixed(2)} cm.`,
    );
  }
  for (const o of openMisses) {
    const sites = t1.readings.filter((x) => x.lakeId === o.lakeId && x.date === o.date && (x.note === 'open water' || x.note === 'open water visible at a distance from shore'));
    L.push(
      `- Open water: on ${day(o.date)} the first table writes open water beside ${sites.length === 1 ? `the ${sites[0].site} site` : `${sites.length} sites`} of ${o.name}, and Nilas's high estimate showed ${cm(o.band.high)} of ice (${o.result}). ` +
        `The same table gives ${listWords(t1.readings.filter((x) => x.lakeId === o.lakeId && x.date === o.date).map((x) => `${x.inches} in at ${where(x.distance)}`))} at the shore there.`,
    );
  }
  L.push(`- The lake behind Kasteel Drive (the city's "Lagoon (Kasteel Drive)") is left out, because neither the city nor the association names the water body.`);
  L.push('');

  L.push('### Measuring day and rescored result');
  L.push('');
  L.push('First scoring, every lake on 7 Dec 2026 (the city page\'s date):');
  L.push('');
  L.push('| Lake | Measured (mean of the city\'s sites) | Nilas on 7 Dec | Result on 7 Dec |');
  L.push('|---|---|---|---|');
  for (const r of f.city) L.push(`| ${esc(r.name)} | ${cm(r.measuredCm)} | ${band(r.band)} | ${r.result} |`);
  L.push('');
  L.push(`Rescored, each lake on the day the association measured it. Sites under ${SHORE_M} m from shore are listed and not scored (the association itself reports six inches "either in the middle or at distances over 100 metres from shore"); the result they would get is given anyway.`);
  L.push('');
  L.push('| Lake | Day measured | Sites (association\'s table) | Measured | Nilas that day | Result |');
  L.push('|---|---|---|---|---|---|');
  for (const r of f.rows)
    L.push(`| ${esc(r.name)} | ${day(r.date)} | ${esc(r.sites)} | ${cm(r.measuredCm)} | ${band(r.band)} | ${r.scored ? r.result : `listed, not scored; would be ${r.result}`} |`);
  L.push('');
  const above = (r: DayRowFacts) => r.result.includes('above the high edge');
  L.push(
    `On 7 Dec, ${f.city.length - cityDangerous.length} of ${f.city.length} lakes were inside the band and ${cityDangerous.length} below the low edge. ` +
      `On the days measured, the ${plural(scored.length, 'scored thickness row')} from these lakes (the readings of the 6 Dec table, which Kam Lake and Yellowknife Bay split over two days each, plus the 29 Nov readings that the 6 Dec table replaced) give ` +
      `${scored.filter((r) => r.result === 'hit').length} inside the band, ${newDangerous.length} below the low edge and ${scored.filter(above).length} above the high edge.` +
      (newDangerous.length ? ` Below the low edge: ${listWords(newDangerous.map((r) => `${r.name} on ${day(r.date)}, ${cm(r.measuredCm)} measured against a low edge of ${cm(r.band.low)}`))}.` : ''),
  );
  L.push('');
  if (listedDangerous.length)
    L.push(
      `Listed and not scored, but below the low edge: ${listWords(listedDangerous.map((r) => `${r.name} on ${day(r.date)}, ${cm(r.measuredCm)} measured near the shore against a low edge of ${cm(r.band.low)}`))}.`,
    );
  L.push('');
  L.push(
    `The tables give thickness to half an inch (${STEP_CM.toFixed(2)} cm). On 7 Dec, Fault Lake and Rat Lake were below the low edge by less than that step (6 in, ${cm(15.24)}, against ${cm(f.city.find((r) => r.lakeId === 'yk:fault')?.band.low ?? 0)} and ${cm(f.city.find((r) => r.lakeId === 'yk:rat')?.band.low ?? 0)}); they were counted as misses then, and the step does not change any count here.`,
  );
  L.push('');

  L.push('### Open water on the first test day');
  L.push('');
  L.push(`The first table (sent out ${day(t1.published)}) writes "open water" beside sites on ${plural(new Set(f.opens.map((o) => o.lakeId)).size, 'lake')}. Each is scored as an open lake on that day.`);
  L.push('');
  L.push('| Lake | Day | Nilas that day | Result |');
  L.push('|---|---|---|---|');
  for (const o of f.opens) L.push(`| ${esc(o.name)} | ${day(o.date)} | ${band(o.band)} | ${o.result} |`);
  L.push('');

  L.push('### Snow and freeze-up');
  L.push('');
  L.push(
    `Snow on the ground at the ECCC station [${f.station.name}, climate ID ${f.station.id}](${f.station.url}) is set beside the Open-Meteo snow depth Nilas read for the lake, and the snow Nilas had on the ice (middle run). Neither the city page nor ECCC gives a freeze-up date for these lakes; the association's first table (7 and 8 Nov) is the earliest dated report of ice on them.`,
  );
  L.push('');
  L.push('| Lake | Day measured | Open-Meteo snow depth | ECCC snow on the ground | Nilas snow on the ice |');
  L.push('|---|---|---|---|---|');
  for (const r of f.rows) L.push(`| ${esc(r.name)} | ${day(r.date)} | ${snow(r.openMeteoSnowCm)} | ${snow(r.stationSnowCm)} | ${cm(r.modelSnowCm)} |`);
  L.push('');
  L.push(
    `On the ${plural(both.length, 'row')} with both values, Open-Meteo's snow depth differs from the station's by at most ${cm(snowGap)}. ` +
      `Nilas had at most ${cm(Math.max(...f.rows.map((r) => r.modelSnowCm)))} of snow on the ice on these days, because the model only gathers snow that falls after its own freeze-up date and settles it to half its depth.`,
  );
  L.push('');
  L.push('| Lake | Size class (area) | Nilas freeze-up: early, middle, late | First table, 7 and 8 Nov | Nilas on 8 Nov |');
  L.push('|---|---|---|---|---|');
  const dOr = (s: string | null) => (s ? day(s) : 'not frozen');
  for (const l of f.lakes)
    L.push(`| ${esc(l.name)} | ${l.depthClass} (${l.areaKm2} km²) | ${dOr(l.freezeUp.early)}, ${dOr(l.freezeUp.likely)}, ${dOr(l.freezeUp.late)} | ${esc(l.firstTest)} | ${band(l.band8Nov)} |`);
  L.push('');

  L.push('### Diagnostic runs (not the app)');
  L.push('');
  L.push(
    `Two changes to the inputs, each run on the same saved weather, to see which one moves the low edge: (1) the ECCC station's snowfall and snow on the ground in place of Open-Meteo's; (2) ${EARLIER_HOW[f.earlierHow]}, which brings the freeze-up closer to the ice the association found on 7 and 8 Nov.`,
  );
  L.push('');
  L.push('| Lake | Day measured | Measured | Low edge (app) | Low edge with station snow | Low edge with earlier freeze-up |');
  L.push('|---|---|---|---|---|---|');
  for (const r of f.rows)
    L.push(`| ${esc(r.name)} | ${day(r.date)} | ${cm(r.measuredCm)} | ${cm(r.band.low)} | ${cm(r.lowWithStationSnow)} | ${cm(r.lowWithEarlierFreezeUp)} |`);
  L.push('');
  L.push(`Station snow moves the low edge by at most ${cm(lowShift)} on these rows.`);
  for (const r of [...newDangerous, ...listedDangerous])
    L.push(
      `${r.name} on ${day(r.date)}: measured ${cm(r.measuredCm)}; low edge ${cm(r.band.low)} in the app, ${cm(r.lowWithStationSnow)} with station snow, ${cm(r.lowWithEarlierFreezeUp)} with the earlier freeze-up${r.lowWithEarlierFreezeUp <= r.measuredCm ? ' (inside the band)' : ` (still ${cm(r.lowWithEarlierFreezeUp - r.measuredCm)} below)`}.`,
    );
  L.push('');

  L.push('### The bays');
  L.push('');
  for (const l of f.lookups)
    L.push(
      l.lake
        ? `- At ${l.point.lat}, ${l.point.lon} (${l.key}) the app's whole lake lookup (lakeAt: Nominatim, then Photon and a Nominatim lookup, ${l.requests} requests) returns ${l.lake.name ?? 'an unnamed water body'}, ${l.lake.id}, ${l.lake.areaKm2} km², size class ${l.lake.depthClass}. This is the outline the live check scores, not Great Slave Lake.`
        : `- At ${l.point.lat}, ${l.point.lon} (${l.key}) the app's lake lookup returns no lake${l.error ? ` (${l.error})` : ''}.`,
    );
  L.push('');
  return L;
}
