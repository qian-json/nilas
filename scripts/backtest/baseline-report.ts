// Markdown tables for the baseline run: overall, by size class, by region, by source,
// and the worst misses with the numbers needed to explain them.
import type { IceStory } from '../../src/core/types';
import { seasonOf } from './sources/syke';
import {
  groupBy,
  iceOnStats,
  openWaterStats,
  scoredReadings,
  thicknessStats,
  type IceOnStats,
  type ThicknessStats,
} from './stats';
import type { BacktestResult, IceOnResult, LakeRef, ThicknessRecord, ThicknessResult } from './types';

export interface Diagnostics {
  story(lakeId: string, date: string): IceStory | null;
  /** °C·days of frost (daily means below 0 °C) from the season start to this date. */
  frost(lakeId: string, date: string): number | null;
  observedIceOn(lakeId: string, date: string): string | null;
  thinnestHole(rec: ThicknessRecord): number | null;
}

export interface BaselineOptions {
  today: string;
  walkCm: number;
  weatherFetched: number;
  weatherCached: number;
  sampleRules: Record<string, string>;
  diag?: Diagnostics;
  worst?: number;
}

const f1 = (n: number | null, unit = '') => (n === null ? '-' : `${n.toFixed(1)}${unit}`);
const sgn = (n: number | null, unit = '') => (n === null ? '-' : `${n > 0 ? '+' : ''}${n.toFixed(1)}${unit}`);
const pct = (n: number | null) => (n === null ? '-' : `${Math.round(n * 100)}%`);
const esc = (s: string) => s.replace(/\|/g, '/').replace(/\n/g, ' ');

function table(head: string[], rows: (string | number)[][]): string {
  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map((c) => esc(String(c))).join(' | ')} |`),
  ].join('\n');
}

const ICE_HEAD = ['Group', 'Dates', 'Ran', 'Model froze', 'Bias', 'Mean abs', 'Median abs', '90th pct abs', 'Early', 'Late', 'Within 7 d', 'In window'];
const iceRow = (label: string, s: IceOnStats) => [
  label,
  s.n,
  s.ran,
  s.predicted,
  sgn(s.biasDays, ' d'),
  f1(s.meanAbsDays, ' d'),
  f1(s.medianAbsDays, ' d'),
  f1(s.p90AbsDays, ' d'),
  pct(s.earlyShare),
  pct(s.lateShare),
  pct(s.within7Share),
  pct(s.inWindowShare),
];

const TH_HEAD = ['Group', 'Readings', 'Bias', 'Mean abs', 'Median abs', '90th pct abs', 'Below band', 'Inside', 'Above', 'Mean width', 'Under 10 cm', '"Maybe" while under 10 cm'];
const thRow = (label: string, s: ThicknessStats) => [
  label,
  s.n,
  sgn(s.biasCm, ' cm'),
  f1(s.meanAbsCm, ' cm'),
  f1(s.medianAbsCm, ' cm'),
  f1(s.p90AbsCm, ' cm'),
  pct(s.belowShare),
  pct(s.insideShare),
  pct(s.aboveShare),
  f1(s.meanWidthCm, ' cm'),
  s.thin,
  s.thinButMaybe,
];

const MONTHS = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthKey = (d: string) => {
  const m = Number(d.slice(5, 7));
  // Season order: Oct..Jun, so sort keys run 1..9.
  const order = m >= 9 ? m - 9 : m + 3;
  return `${String(order).padStart(2, '0')} ${MONTHS[m]}`;
};

const lakeLabel = (l: LakeRef) => l.name ?? l.id;
const bandText = (t: ThicknessResult) => (t.band ? `${t.band.low} / ${t.band.mid} / ${t.band.high}` : '-');
const sourceOf = (s: string) => s.replace(/ freeze-up$/, '');

export function baselineMarkdown(result: BacktestResult, o: BaselineOptions): string {
  const worst = o.worst ?? 10;
  const out: string[] = [];
  const push = (...lines: string[]) => out.push(...lines);
  const ice = scoredReadings(result.thickness);
  // Lasting-ice dates (SYKE flag 30) are a second definition of ice-on: counted in the sample
  // tables, scored on their own row, and left out of every other ice-on row.
  const allIceOn = result.iceOn;
  const iceOn = allIceOn.filter((r) => r.record.kind !== 'lasting');
  const lastingIceOn = allIceOn.filter((r) => r.record.kind === 'lasting');

  push(`Run on ${o.today}. ${result.runs} lake-seasons; ${result.failures.length} failed.`);
  push(`Open-Meteo: ${o.weatherFetched} requests sent in this run, ${o.weatherCached} answered from the disk cache.`);
  push('');

  // ---- sample ----
  push('### Sample', '');
  const bySource = groupBy([...result.thickness.map((t) => ({ s: sourceOf(t.record.source), k: 't' as const, l: t.record.lake, d: t.record.date })), ...allIceOn.map((r) => ({ s: sourceOf(r.record.source), k: 'o' as const, l: r.record.lake, d: r.record.iceOn }))], (x) => x.s);
  push(
    table(
      ['Source', 'Lakes', 'Lake-seasons', 'Thickness readings', 'Ice-on dates'],
      [...bySource].map(([s, xs]) => [
        s,
        new Set(xs.map((x) => x.l.id)).size,
        new Set(xs.map((x) => `${x.l.id}#${seasonOf(x.d)}`)).size,
        xs.filter((x) => x.k === 't').length,
        xs.filter((x) => x.k === 'o').length,
      ]),
    ),
  );
  push('');
  for (const [k, v] of Object.entries(o.sampleRules)) push(`- ${k}: ${v}`);
  push('');
  const lakes = new Map<string, { l: LakeRef; t: number; o: number; seasons: Set<string> }>();
  for (const t of result.thickness) {
    const x = lakes.get(t.record.lake.id) ?? { l: t.record.lake, t: 0, o: 0, seasons: new Set<string>() };
    x.t++;
    x.seasons.add(seasonOf(t.record.date));
    lakes.set(t.record.lake.id, x);
  }
  for (const r of allIceOn) {
    const x = lakes.get(r.record.lake.id) ?? { l: r.record.lake, t: 0, o: 0, seasons: new Set<string>() };
    x.o++;
    x.seasons.add(seasonOf(r.record.iceOn));
    lakes.set(r.record.lake.id, x);
  }
  push(
    table(
      ['Lake', 'Id', 'Region', 'Class', 'Area km²', 'Point', 'Seasons', 'Thickness', 'Ice-on', 'Where the numbers come from'],
      [...lakes.values()]
        .sort((a, b) => ((a.l.region ?? '') + a.l.id < (b.l.region ?? '') + b.l.id ? -1 : 1))
        .map(({ l, t, o: n, seasons }) => [
          lakeLabel(l),
          l.id,
          l.region ?? '-',
          l.depthClass,
          l.areaKm2 < 1 ? l.areaKm2.toFixed(2) : l.areaKm2.toFixed(1),
          `${l.center.lat.toFixed(3)}, ${l.center.lon.toFixed(3)}`,
          seasons.size,
          t,
          n,
          l.note ?? '',
        ]),
    ),
  );
  push('');

  // ---- ice-on ----
  push('### Ice-on', '');
  push('Error is the model\'s "likely" freeze-up minus the observed date. Negative means the model froze too early. "In window" means the observed date fell between the model\'s early and late dates.', '');
  const iceRows: (string | number)[][] = [iceRow('All', iceOnStats(iceOn))];
  for (const [k, v] of groupBy(iceOn, (r) => r.record.lake.depthClass)) iceRows.push(iceRow(`Class: ${k}`, iceOnStats(v)));
  for (const [k, v] of groupBy(iceOn, (r) => r.record.lake.region ?? '-')) iceRows.push(iceRow(`Region: ${k}`, iceOnStats(v)));
  for (const [k, v] of groupBy(iceOn, (r) => sourceOf(r.record.source))) iceRows.push(iceRow(`Source: ${k}`, iceOnStats(v)));
  if (lastingIceOn.length) iceRows.push(iceRow('Lasting ice (SYKE flag 30), not in the rows above', iceOnStats(lastingIceOn)));
  push(table(ICE_HEAD, iceRows), '');

  // ---- thickness ----
  push('### Thickness', '');
  push(`Every reading that got a band, 0 cm readings (open water at the hole) included. Error is the band's middle minus the measured thickness. "Below band" is the dangerous side: the measured ice was thinner than even the low edge. "Under 10 cm" counts readings below the app's walking threshold (${o.walkCm} cm); the last column counts how many of those days the app would have said "maybe, drill and measure".`, '');
  const thRows: (string | number)[][] = [thRow('All', thicknessStats(ice, o.walkCm))];
  for (const [k, v] of groupBy(ice, (r) => r.record.lake.depthClass)) thRows.push(thRow(`Class: ${k}`, thicknessStats(v, o.walkCm)));
  for (const [k, v] of groupBy(ice, (r) => r.record.lake.region ?? '-')) thRows.push(thRow(`Region: ${k}`, thicknessStats(v, o.walkCm)));
  for (const [k, v] of groupBy(ice, (r) => sourceOf(r.record.source))) thRows.push(thRow(`Source: ${k}`, thicknessStats(v, o.walkCm)));
  for (const [k, v] of groupBy(ice, (r) => monthKey(r.record.date))) thRows.push(thRow(`Month: ${k.slice(3)}`, thicknessStats(v, o.walkCm)));
  push(table(TH_HEAD, thRows), '');

  const ow = openWaterStats(result.thickness);
  push(
    `Readings of 0 cm (open water at the hole): ${ow.n}. On ${ow.lowAboveZero} of them the band's low edge was above 0 cm, and on ${ow.maybe} the app would have said "maybe, drill and measure".`,
    '',
  );

  // ---- "maybe" on thin ice or open water ----
  const maybeThin = result.thickness.filter(
    (t) => t.band !== null && t.verdict === 'maybe-drill' && t.record.iceCm < o.walkCm,
  );
  push(`### Days the app would have said "maybe, drill and measure" while the hole showed under ${o.walkCm} cm`, '');
  if (maybeThin.length === 0) push('None.', '');
  else
    push(
      table(
        ['Lake', 'Class', 'Date', 'Measured', 'Band low / mid / high', 'Source'],
        maybeThin.map((t) => [
          `${lakeLabel(t.record.lake)} (${t.record.lake.region})`,
          t.record.lake.depthClass,
          t.record.date,
          `${t.record.iceCm} cm`,
          bandText(t),
          t.record.source,
        ]),
      ),
      '',
    );

  // ---- worst thickness misses ----
  const d = o.diag;
  const below = ice.filter((t) => t.position === 'below');
  const worstPerSeason = new Map<string, ThicknessResult>();
  for (const t of below) {
    const k = `${t.record.lake.id}#${seasonOf(t.record.date)}`;
    const prev = worstPerSeason.get(k);
    if (!prev || t.band!.low - t.record.iceCm > prev.band!.low - prev.record.iceCm) worstPerSeason.set(k, t);
  }
  const worstBelow = [...worstPerSeason.values()]
    .sort((a, b) => b.band!.low - b.record.iceCm - (a.band!.low - a.record.iceCm))
    .slice(0, worst);
  push(`### Worst misses below the band (the worst reading of each lake-season, top ${worst})`, '');
  push(
    table(
      ['#', 'Lake', 'Class', 'Date', 'Measured', 'Band low / mid / high', 'Short by', 'App would say', 'Model freeze-up early / likely / late', 'Observed ice-on', 'Frost to date', 'Model snow on ice', 'Thinnest hole'],
      worstBelow.map((t, i) => {
        const story = d?.story(t.record.lake.id, t.record.date) ?? null;
        const day = story?.days.find((x) => x.date === t.record.date) ?? null;
        const fz = story?.freezeUp;
        return [
          i + 1,
          `${lakeLabel(t.record.lake)} (${t.record.lake.region})`,
          t.record.lake.depthClass,
          t.record.date,
          `${t.record.iceCm} cm`,
          bandText(t),
          `${(t.band!.low - t.record.iceCm).toFixed(1)} cm`,
          t.verdict ?? '-',
          fz ? `${fz.early ?? '-'} / ${fz.likely ?? '-'} / ${fz.late ?? '-'}` : '-',
          d?.observedIceOn(t.record.lake.id, t.record.date) ?? '-',
          d?.frost(t.record.lake.id, t.record.date) != null ? `${d.frost(t.record.lake.id, t.record.date)} °C·d` : '-',
          day ? `${day.snowOnTopCm} cm` : '-',
          d?.thinnestHole(t.record) != null ? `${d.thinnestHole(t.record)} cm` : '-',
        ];
      }),
    ),
    '',
  );

  // ---- worst ice-on misses ----
  const ran = iceOn.filter((r) => !r.noData);
  const worstOn = [...ran]
    .sort((a, b) => score(b) - score(a))
    .slice(0, worst);
  push(`### Worst ice-on misses (top ${worst}; seasons where the model never froze come first)`, '');
  push(
    table(
      ['#', 'Lake', 'Class', 'Observed', 'Model early / likely / late', 'Error', 'Frost to observed date', 'Source'],
      worstOn.map((r, i) => [
        i + 1,
        `${lakeLabel(r.record.lake)} (${r.record.lake.region})`,
        r.record.lake.depthClass,
        r.record.iceOn,
        `${r.early ?? '-'} / ${r.likely ?? 'none'} / ${r.late ?? '-'}`,
        r.errorDays === null ? 'model never froze' : sgn(r.errorDays, ' d'),
        d?.frost(r.record.lake.id, r.record.iceOn) != null ? `${d.frost(r.record.lake.id, r.record.iceOn)} °C·d` : '-',
        r.record.source,
      ]),
    ),
    '',
  );

  if (result.failures.length) {
    push('### Runs that failed', '');
    push(table(['Lake', 'Season from', 'Records', 'Reason'], result.failures.map((f) => [f.lakeId, f.season, f.records, f.reason.slice(0, 160)])), '');
  }
  return out.join('\n');
}

function score(r: IceOnResult): number {
  return r.errorDays === null ? 10_000 : Math.abs(r.errorDays);
}
