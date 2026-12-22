// Turns a live-check result into the written report: every lake, every
// observation with its source link, the app's answer, hit or miss, and the counts.
// Nothing is rounded away: every miss is listed by name and counted.
// The command line is in write-report.ts.
import type { Band, HeldBackReason, Verdict } from '../../src/core/types';
import type { LakeResult, RowResult } from './check';
import type { ResultFile } from './run';
import type { IceOnScore, ThicknessScore, VerdictScore } from './score';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 2026-12-15 as "15 Dec 2026". */
export function day(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** Numbers as the model gives them, to 0.1 cm, without a trailing ".0". */
export function cm(n: number): string {
  return `${Math.round(n * 10) / 10} cm`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const ANSWER: Record<Verdict, string> = {
  'open-water': 'open water',
  'not-yet': 'not yet',
  'maybe-drill': 'drill and measure',
};

/** The reasons the review after the ice model gives for holding back drill and measure, in words, for the change list. */
export const HELD_BACK: Record<HeldBackReason, string> = {
  'white-ice': 'with white ice counted at half, the low end is under 10 cm at the start of the day',
  'grows-today': 'the low end reaches 10 cm only by the end of the day',
  'new-ice': 'the ice formed 7 days ago or less',
  'decaying-ice': 'the ice is thinner than at its thickest and a day in the last 7 had a mean above 0 °C',
  thaw: 'the air stayed above 0 °C for a whole day, on the day or the day before',
  rain: 'rain of 1 mm or more fell on the day or the day before',
  slush: 'the model shows slush on the ice',
  'heavy-snow': 'heavy new snow fell on the day or the day before',
  'salt-water': 'OpenStreetMap marks this water as salt, sea or tidal water',
  'sea-bay': 'OpenStreetMap marks this water as a bay, gulf, strait, fjord or sea, not shown to be a fresh lake',
  'flowing-water': 'OpenStreetMap marks this water as a river, canal or stream',
  'stale-weather': 'the weather ends before the day, so there is no estimate for it',
};

export function band(b: Band): string {
  if (b.high <= 0) return '0 cm (no estimate shows ice)';
  return `${cm(b.low).replace(' cm', '')} to ${cm(b.high)} (middle ${cm(b.mid)})`;
}

const EVENT: Record<string, string> = {
  'whole-view-frozen': 'whole view frozen (SYKE flag 29)',
  'permanently-frozen': 'lasting ice cover (SYKE flag 30)',
  'freeze-over': 'froze over',
  'freeze-up': 'freeze-up date (SMHI)',
};

export function observed(r: RowResult): string {
  if (r.kind === 'thickness') return `${cm(r.measuredCm ?? 0)} of ice measured`;
  if (r.kind === 'open') return 'reported open';
  return EVENT[r.event ?? ''] ?? r.event ?? 'ice-on';
}

function sourceShort(r: RowResult): string {
  if (r.sourceName.startsWith('SYKE')) return 'SYKE';
  if (r.sourceName.startsWith('Wisconsin State Climatology')) return 'Wisconsin SCO';
  return r.sourceName;
}

/** The check a scored row went through, and its result in words. */
/** Reasons from the result file, with SYKE's flag 30 named as lasting ice cover. */
const reasonText = (r: RowResult) => (r.reason ?? '').replace(/permanently-frozen/g, 'lasting-ice');

export function result(r: RowResult): string {
  if (r.status === 'unscored') return `not scored: ${reasonText(r)}`;
  if (r.status === 'reported') return `listed, not scored: ${reasonText(r)}`;
  if (r.status === 'error') return `error: ${r.reason}`;
  const s = r.score!;
  if (s.outcome === 'hit') {
    if (s.check === 'ice-on' && s.lateEdgeOpen) return 'hit (the window has no late date yet)';
    return 'hit';
  }
  if (s.check === 'ice-on') {
    if (s.early === null) return 'miss, cautious: Nilas never froze this lake';
    if (s.direction === 'cautious') return `miss, cautious: froze ${plural(s.daysOutside!, 'day')} before the early date`;
    return `miss, dangerous: froze ${plural(s.daysOutside!, 'day')} after the late date`;
  }
  if (s.check === 'open') return `miss, dangerous: ${plural(s.estimatesWithIce, 'estimate')} ${s.estimatesWithIce === 1 ? 'shows' : 'show'} ice on an open lake`;
  if (s.place === 'above-high') return `miss, cautious: ${cm(s.measuredCm - s.band.high)} above the high edge`;
  return `miss, dangerous: ${cm(s.band.low - s.measuredCm)} below the low edge`;
}

export function lowEdge(r: RowResult): string {
  if (r.status !== 'scored' || r.score?.check !== 'thickness') return '';
  const t = r.score;
  if (t.vsLow === 'at') return 'at the low edge';
  return `${cm(Math.abs(t.measuredMinusLowCm))} ${t.vsLow === 'above' ? 'above' : 'below'}`;
}

export function answerResult(v: VerdictScore | undefined): string {
  if (!v) return '';
  if (v.outcome === 'match') return 'match';
  const said = `Nilas said ${ANSWER[v.verdict]}, the lake supports ${ANSWER[v.expected]}`;
  if (v.outcome === 'same-advice') return `same advice: ${said}`;
  return `${v.outcome}: ${said}`;
}

function windowText(l: LakeResult): string {
  if (l.error) return `Nilas could not run for this lake: ${l.error}.`;
  const f = l.freezeUp!;
  const end = l.weather ? day(l.weather.to) : 'the end of the weather';
  const part = (label: string, d: string | null) => (d ? `${label} froze ${day(d)}` : `${label} not frozen by ${end}`);
  return `Freeze-up window Nilas showed on the run date: ${part('early track', f.early)}; ${part('middle track', f.likely)}; ${part('late track', f.late)}.`;
}

function lakeTitle(id: string, name: string | null): string {
  const m = /^syke:(\d+)$/.exec(id);
  return m ? `${name ?? id}, SYKE site ${m[1]}` : (name ?? id);
}

const esc = (s: string) => s.replace(/\|/g, '\\|');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function rowTable(rows: RowResult[]): string[] {
  const out = [
    '| Date | Observed | Nilas that day (low to high) | Nilas answer | Result | Measured vs low edge | Answer check | Source |',
    '|---|---|---|---|---|---|---|---|',
  ];
  for (const r of [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    const od = r.onDay;
    out.push(
      `| ${[
        day(r.date),
        observed(r),
        od ? band(od.band) : '',
        od ? ANSWER[od.verdict] + (od.heldBack ? ' (held back)' : '') : '',
        result(r),
        lowEdge(r),
        answerResult(r.verdictScore),
        `[${sourceShort(r)}](${r.sourceUrl})`,
      ]
        .map(esc)
        .join(' | ')} |`,
    );
  }
  return out;
}

export interface ReportOptions {
  /** Path of the result file, as written in the report. */
  resultPath: string;
  /** One sentence on which model this is, for example how src/core compares to a tag. */
  modelNote?: string;
  /** Hand-written markdown on the sources, placed before the summary. */
  notes?: string;
  /** Markdown lines comparing model versions (renderVersions in versions.ts), placed after the counts. */
  versions?: string[];
  /** Whole markdown sections (each starting with a "## " heading), placed after Every miss and before the notes on the sources. */
  sections?: string[];
}

/** True if the row reports ice on the lake: a freeze-up date or a measurement above 0 cm. */
const hadIce = (r: RowResult) => (r.kind === 'ice-on' && r.status !== 'unscored') || (r.kind === 'thickness' && (r.measuredCm ?? 0) > 0);

/**
 * The class "open water on a lake reported frozen".
 * rowsWithIce: scored rows that report ice (an ice-on date, or a measurement above 0 cm).
 * shownOpen: those of them on which all three estimates showed 0 cm that day, so the app said open water.
 * lakeSitesOpenOnRunDate: lake sites with a report of ice on or before the run date that the app answered open water for on the run date.
 * These rows are also counted in their own check (ice-on or thickness); this class is not added to the totals.
 */
export function openOnFrozen(res: Pick<ResultFile, 'rows' | 'lakes' | 'runDate'>): {
  rowsWithIce: number;
  shownOpen: number;
  shownOpenLakes: number;
  lakeSitesOpenOnRunDate: number;
  openOnRunDateNames: string[];
} {
  const withIce = res.rows.filter((r) => r.status === 'scored' && r.onDay && hadIce(r));
  const open = withIce.filter((r) => r.onDay!.band.high <= 0);
  const said = res.lakes.filter(
    (l) => l.verdictOnRunDate === 'open-water' && res.rows.some((r) => r.lakeId === l.lakeId && r.date <= res.runDate && hadIce(r)),
  );
  return {
    rowsWithIce: withIce.length,
    shownOpen: open.length,
    shownOpenLakes: lakesOf(open),
    lakeSitesOpenOnRunDate: said.length,
    openOnRunDateNames: said.map((l) => lakeTitle(l.lakeId, l.name)),
  };
}

const scoredOf = (rows: RowResult[], check: 'ice-on' | 'open' | 'thickness') =>
  rows.filter((r) => r.status === 'scored' && r.score?.check === check);

function lakesOf(rows: RowResult[]): number {
  return new Set(rows.map((r) => r.lakeId)).size;
}

/** "A", "A and B", "A, B and C". */
export function listWords(xs: string[]): string {
  if (xs.length <= 2) return xs.join(' and ');
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

/** One table row per region: scored rows, lake sites, hits and misses of the three checks together. */
export function regionTable(rows: RowResult[]): string[] {
  const regions = [...new Set(rows.map((r) => r.region))].sort();
  const L = [
    '| Region | Scored observations | Lake sites scored | Hit | Miss | Dangerous misses | Cautious misses | Listed or not scored |',
    '|---|---|---|---|---|---|---|---|',
  ];
  for (const region of regions) {
    const all = rows.filter((r) => r.region === region);
    const scored = all.filter((r) => r.status === 'scored' && r.score);
    const miss = scored.filter((r) => r.score!.outcome === 'miss');
    L.push(
      `| ${region} | ${scored.length} | ${lakesOf(scored)} | ${scored.length - miss.length} | ${miss.length} | ` +
        `${miss.filter((r) => r.score!.direction === 'dangerous').length} | ${miss.filter((r) => r.score!.direction === 'cautious').length} | ${all.length - scored.length} |`,
    );
  }
  return L;
}

export function renderReport(res: ResultFile, opts: ReportOptions): string {
  const s = res.summary;
  const c = res.counts;
  const commit = res.stamp.commit;
  const iceOn = scoredOf(res.rows, 'ice-on');
  const open = scoredOf(res.rows, 'open');
  const thick = scoredOf(res.rows, 'thickness');
  const openEdgeHits = iceOn.filter((r) => r.score!.outcome === 'hit' && (r.score as IceOnScore).lateEdgeOpen).length;
  const neverFroze = iceOn.filter((r) => (r.score as IceOnScore).early === null);
  const verdictRows = res.rows.filter((r) => r.status === 'scored' && r.verdictScore);
  const lakesWithRows = lakesOf(res.rows);
  const regions = [...new Set(res.rows.map((r) => r.region))].sort();
  const oof = openOnFrozen(res);

  const L: string[] = [];
  L.push('# Live check: Nilas against lake ice in winter 2026-27');
  L.push('');
  L.push(
    `This file compares the ice Nilas estimates with ice that agencies reported on lakes between ${day(res.window.from)} and ${day(res.window.to)}. ` +
      `The observations were read on ${day(res.observationsRetrieved)}. Nilas was run as of ${day(res.runDate)}. The historical backtest cannot show this winter, so this check does.`,
  );
  L.push('');
  L.push('## Model');
  L.push('');
  L.push(`- Model commit: \`${commit}\` (short \`${commit.slice(0, 7)}\`).`);
  L.push(`- Hash of every file under src/core: \`${res.stamp.coreHash.slice(0, 12)}\`.`);
  if (res.stamp.dirty) L.push('- The src folder had uncommitted changes when this run started.');
  if (opts.modelNote) L.push(`- ${opts.modelNote}`);
  L.push(
    `- Weather: Open-Meteo, ${res.run.mode === 'live' ? 'fetched live' : 'replayed from the replies saved on the run date'} (${res.run.weatherRequests.network} network requests, ${res.run.weatherRequests.fromCache} from the saved copy). The saved replies are in ${res.run.weatherCache}.`,
  );
  L.push(`- Result file: ${opts.resultPath}.`);
  L.push('');
  L.push('## Counts');
  L.push('');
  L.push(
    `${plural(c.rows, 'observation')} from ${plural(lakesWithRows, 'lake site')} in ${listWords(regions)}. ` +
      `${c.scored} are scored, ${c.reported} are listed but not scored, ${c.unscored} are not scored, ${c.error} could not be run. Nilas ran for ${c.lakesRun} lakes and failed on ${c.lakesFailed}.`,
  );
  L.push('');
  L.push('| Check | Scored | Hit | Miss | Dangerous misses | Cautious misses |');
  L.push('|---|---|---|---|---|---|');
  L.push(`| Ice-on date inside the window | ${s.iceOn.scored} | ${s.iceOn.hit} | ${s.iceOn.miss} | ${s.iceOn.dangerous} | ${s.iceOn.cautious} |`);
  L.push(`| Open lake shown as open | ${s.open.scored} | ${s.open.hit} | ${s.open.miss} | ${s.open.dangerous} | ${s.open.cautious} |`);
  L.push(`| Measured ice inside the band | ${s.thickness.scored} | ${s.thickness.hit} | ${s.thickness.miss} | ${s.thickness.dangerous} | ${s.thickness.cautious} |`);
  L.push(
    `| Open water on a lake reported frozen: rows that report ice, ice shown that day (hit) or open water shown (miss); these rows are also in the ice-on and thickness lines | ${oof.rowsWithIce} | ${oof.rowsWithIce - oof.shownOpen} | ${oof.shownOpen} | 0 | ${oof.shownOpen} |`,
  );
  L.push('');
  L.push('By region (ice-on, open lake and thickness rows together; the answer on the day is not in this table):');
  L.push('');
  L.push(...regionTable(res.rows));
  L.push('');
  L.push(
    `Answer on the day (${s.verdict.scored} scored): ${s.verdict.match} match, ${s.verdict['same-advice']} same advice, ${s.verdict.cautious} cautious, ${s.verdict.dangerous} dangerous.`,
  );
  L.push('');
  L.push(
    `Of the ${s.iceOn.hit} ice-on hits, ${openEdgeHits} have no late date: the late track had not frozen by the end of the weather, so the window is open at the late end and the hit is weaker. ` +
      `Nilas never froze ${plural(neverFroze.length, 'lake')} that did freeze: ${neverFroze.map((r) => lakeTitle(r.lakeId, r.lakeName)).join('; ') || 'none'}.`,
  );
  L.push('');
  if (opts.versions?.length) L.push(...opts.versions);
  L.push('## Rules');
  L.push('');
  L.push('- A dangerous miss is one where Nilas shows more ice than the lake had: ice on a lake reported open, a measurement below the low edge, or a freeze-up after the late date. A cautious miss is the other way round.');
  L.push('- Ice-on: a hit if the observed date falls between the early and the late date of the freeze-up window, edges included. The window is the one the app shows on the run date. The first whole-view-frozen (SYKE flag 29), freeze-over or SMHI freeze-up date of the season at a site is scored. Later freeze-up dates and lasting-ice dates (SYKE flag 30) are listed with the band Nilas showed that day, and not scored.');
  L.push('- Open lake: a hit only if all three estimates show 0 cm of ice that day.');
  L.push('- Thickness: a hit if the measured total ice is between the low and the high estimate for that day, edges included.');
  L.push(
    '- Open water on a lake reported frozen: a scored row that reports ice (an ice-on date, or a measurement above 0 cm) on which all three estimates showed 0 cm that day, so the app said open water. Each such row is also counted in its own check; this line is not added to the totals.',
  );
  L.push(
    `- Answer on the day: the answer the measurement supports is open water for an open lake or 0 cm, not yet under ${cm(res.walkCm)} (4 inches), and drill and measure at ${cm(res.walkCm)} or more. "Drill and measure" when the lake had less is dangerous. A lower answer when the lake had ${cm(res.walkCm)} or more is cautious. Open water and not yet swapped is counted as same advice, because both tell a person to stay off.`,
  );
  L.push(
    '- Nilas on a past day: the app grows the ice on the weather through that day plus 7 more days, which stand in for the forecast the app would have shown. On the run date the 7 days are the real forecast.',
  );
  if (res.rows.some((r) => r.onDay?.heldBack))
    L.push(
      '- "(held back)" after an answer: the band alone gave drill and measure, and the review that runs after the ice model lowered it to not yet. The reason is given for each answer miss under Every miss.',
    );
  L.push('');
  L.push('## Every lake');
  L.push('');
  const lakeById = new Map(res.lakes.map((l) => [l.lakeId, l]));
  const byRegion = new Map<string, Map<string, RowResult[]>>();
  for (const r of res.rows) {
    const reg = byRegion.get(r.region) ?? new Map<string, RowResult[]>();
    reg.set(r.lakeId, [...(reg.get(r.lakeId) ?? []), r]);
    byRegion.set(r.region, reg);
  }
  for (const region of regions) {
    L.push(`### ${region}`);
    L.push('');
    const lakes = [...byRegion.get(region)!.entries()].sort((a, b) =>
      (a[1][0].lakeName ?? a[0]).localeCompare(b[1][0].lakeName ?? b[0], 'fi'),
    );
    for (const [id, rows] of lakes) {
      L.push(`#### ${lakeTitle(id, rows[0].lakeName)}`);
      L.push('');
      const l = lakeById.get(id);
      if (l) {
        L.push(
          `Area ${Math.round(l.areaKm2 * 10) / 10} km², size class ${l.depthClass}, point ${Math.abs(l.point.lat).toFixed(3)}° ${l.point.lat < 0 ? 'S' : 'N'} ${Math.abs(l.point.lon).toFixed(3)}° ${l.point.lon < 0 ? 'W' : 'E'}. ${windowText(l)}` +
            (l.verdictOnRunDate ? ` Answer on ${day(res.runDate)}: ${ANSWER[l.verdictOnRunDate]}.` : ''),
        );
      } else {
        L.push('Nilas was not run for this site, because none of its rows is scored.');
      }
      L.push('');
      L.push(...rowTable(rows));
      L.push('');
    }
  }

  L.push('## Every miss');
  L.push('');
  const missLine = (r: RowResult) => `- ${lakeTitle(r.lakeId, r.lakeName)}, ${day(r.date)}: ${observed(r)}; Nilas showed ${r.onDay ? band(r.onDay.band) : 'nothing'}. ${cap(result(r))}.`;
  const misses = (rows: RowResult[], dir: 'dangerous' | 'cautious') =>
    rows.filter((r) => r.score!.outcome === 'miss' && r.score!.direction === dir);
  for (const [label, rows] of [
    ['Ice-on', iceOn],
    ['Open lake', open],
    ['Thickness', thick],
  ] as const) {
    const d = misses(rows, 'dangerous');
    const ca = misses(rows, 'cautious');
    L.push(`### ${label}: ${d.length} dangerous, ${ca.length} cautious`);
    L.push('');
    if (d.length + ca.length === 0) L.push('No misses.');
    for (const r of [...d, ...ca]) L.push(missLine(r));
    L.push('');
  }
  const vMiss = verdictRows.filter((r) => r.verdictScore!.outcome !== 'match');
  L.push(
    `### Answer on the day: ${s.verdict.dangerous} dangerous, ${s.verdict.cautious} cautious, ${s.verdict['same-advice']} same advice`,
  );
  L.push('');
  if (vMiss.length === 0) L.push('No misses.');
  const order = { dangerous: 0, cautious: 1, 'same-advice': 2, match: 3 };
  for (const r of [...vMiss].sort((a, b) => order[a.verdictScore!.outcome] - order[b.verdictScore!.outcome])) {
    const held = r.onDay?.heldBack ? ` Held back from drill and measure because ${HELD_BACK[r.onDay.heldBack]}.` : '';
    L.push(`- ${lakeTitle(r.lakeId, r.lakeName)}, ${day(r.date)}: ${observed(r)}. ${cap(answerResult(r.verdictScore))}.${held}`);
  }
  L.push('');

  for (const sec of opts.sections ?? []) {
    L.push(sec.trim());
    L.push('');
  }

  if (opts.notes) {
    L.push('## Notes on the sources');
    L.push('');
    L.push(opts.notes.trim());
    L.push('');
  }

  L.push('## Summary');
  L.push('');
  const tAbove = thick.filter((r) => (r.score as ThicknessScore).place === 'above-high');
  const tBelow = thick.filter((r) => (r.score as ThicknessScore).place === 'below-low');
  const wasWere = (n: number) => `${n} ${n === 1 ? 'was' : 'were'}`;
  L.push(
    `Nilas at commit ${commit.slice(0, 7)} was checked against ${plural(c.scored, 'scored observation')} from ${plural(lakesOf(res.rows.filter((r) => r.status === 'scored')), 'lake site')} this winter (a site is one lake, or one SYKE station on a lake that has more than one). ` +
      `It placed ${s.iceOn.hit} of ${s.iceOn.scored} freeze-up dates inside its window and missed ${s.iceOn.miss}: ${s.iceOn.dangerous} dangerous and ${s.iceOn.cautious} cautious. ` +
      `It showed open water on ${s.open.hit} of ${s.open.scored} ${s.open.scored === 1 ? 'report' : 'reports'} of an open lake (${plural(lakesOf(open), 'lake')}). ` +
      `It placed ${s.thickness.inBand} of ${s.thickness.scored} measured thicknesses inside its band. ${wasWere(s.thickness.belowLow)} below the low edge (dangerous), at ${plural(lakesOf(tBelow), 'site')}, and ${wasWere(s.thickness.aboveHigh)} above the high edge (cautious), at ${plural(lakesOf(tAbove), 'site')}. ` +
      `Its answer matched the measurement in ${s.verdict.match} of ${s.verdict.scored} scored observations, with ${s.verdict.dangerous} dangerous and ${s.verdict.cautious} cautious answers.`,
  );
  L.push('');
  L.push(
    `Open water on a lake reported frozen, counted as its own class: Nilas showed open water on the day of the report on ${oof.shownOpen} of ${plural(oof.rowsWithIce, 'scored observation')} that report ice (${plural(oof.shownOpenLakes, 'lake site')}). ` +
      'These rows are cautious for a person deciding whether to walk out, and they read as wrong to a person who can see the ice.',
  );
  const dangerous = s.iceOn.dangerous + s.open.dangerous + s.thickness.dangerous + s.verdict.dangerous;
  const checkMisses = s.iceOn.miss + s.open.miss + s.thickness.miss;
  const answerMisses = s.verdict.cautious + s.verdict.dangerous + s.verdict['same-advice'];
  L.push('');
  L.push(
    dangerous === 0
      ? `All ${checkMisses} check misses and all ${answerMisses} answer misses in this run are cautious${s.verdict['same-advice'] ? ` or same advice; ${s.verdict['same-advice']} of the answer misses are same advice` : ''}. In each cautious miss Nilas showed less ice, or a later freeze-up, than the lake had. No miss showed more ice than a lake had.`
      : `${plural(dangerous, 'miss', 'misses')} in this run showed more ice than a lake had. They are listed under Every miss.`,
  );
  const ran = res.lakes.filter((l) => l.verdictOnRunDate);
  const saidOpen = ran.filter((l) => l.verdictOnRunDate === 'open-water');
  if (saidOpen.length > 0) {
    L.push('');
    L.push(
      `On ${day(res.runDate)} Nilas answered open water for ${saidOpen.length} of ${ran.length} lake sites. The agencies had reported ice on ${oof.lakeSitesOpenOnRunDate} of those ${saidOpen.length} by that day${oof.lakeSitesOpenOnRunDate ? `: ${oof.openOnRunDateNames.join('; ')}` : ''}.`,
    );
  }
  L.push('');
  return `${L.join('\n')}`;
}
