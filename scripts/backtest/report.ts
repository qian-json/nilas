// Markdown report of a backtest run.
import { NAME } from '../../src/brand';
import type { BacktestResult, IceOnSummary, ThicknessResult, ThicknessSummary } from './types';

export interface ReportOptions {
  generatedAt?: string;
  sources?: string[];
  /** Rows in each worst-miss table. */
  worst?: number;
  walkCm?: number;
}

const cm = (n: number | null) => (n === null ? '–' : `${n > 0 ? '+' : ''}${n.toFixed(1)} cm`);
const abs = (n: number | null, unit: string) => (n === null ? '–' : `${n.toFixed(1)} ${unit}`);
const days = (n: number | null) => (n === null ? '–' : `${n > 0 ? '+' : ''}${n.toFixed(1)} d`);
const pct = (n: number | null) => (n === null ? '–' : `${(n * 100).toFixed(0)}%`);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function table(head: string[], rows: string[][]): string {
  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(esc).join(' | ')} |`),
  ].join('\n');
}

function thicknessRows(s: ThicknessSummary): string[][] {
  return [
    ['Measurements', `${s.n} (${s.scored} scored)`],
    ['Bias (model middle minus measured)', cm(s.biasCm)],
    ['Mean absolute error', abs(s.maeCm, 'cm')],
    ['RMSE', abs(s.rmseCm, 'cm')],
    ["Below the band's low edge (the side that overstates the ice)", pct(s.belowShare)],
    ['Inside the band', pct(s.insideShare)],
    ['Above the band', pct(s.aboveShare)],
    ['"Maybe: drill" while measured ice was under the walking threshold', String(s.verdictMisses)],
  ];
}

function iceOnRows(s: IceOnSummary): string[][] {
  return [
    ['Seasons', `${s.n} (${s.predicted} with a predicted freeze-up)`],
    ['Bias (likely minus observed)', days(s.biasDays)],
    ['Mean absolute error', abs(s.maeDays, 'days')],
    ['Observed date inside the early-late window', pct(s.inWindowShare)],
    ['Model froze before the observed date', pct(s.earlyShare)],
  ];
}

const lakeLabel = (r: { lake: { id: string; name: string | null } }) =>
  r.lake.name ? `${r.lake.name} (${r.lake.id})` : r.lake.id;

const bandText = (t: ThicknessResult) => (t.band ? `${t.band.low}–${t.band.mid}–${t.band.high}` : '–');

export function toMarkdown(result: BacktestResult, opts: ReportOptions = {}): string {
  const worst = opts.worst ?? 10;
  const out: string[] = [];
  const s = result.summary;

  out.push(`# ${NAME} backtest`);
  out.push('');
  out.push(
    `Generated ${opts.generatedAt ?? new Date().toISOString()}. ${result.runs} lake-seasons run` +
      (result.failures.length ? `, ${result.failures.length} failed` : '') +
      '.',
  );
  if (opts.sources?.length) {
    out.push('');
    out.push('Sources:');
    for (const src of opts.sources) out.push(`- ${src}`);
  }
  out.push('');
  out.push(
    'The model gives a thickness band (low, middle, high). A measurement below the low edge means even the ' +
      'cautious end was too thick: that is the dangerous miss, so it is counted on its own. These numbers ' +
      'describe estimates against past measurements and say nothing about any ice being fit to stand on.',
  );

  out.push('');
  out.push('## Thickness');
  out.push('');
  if (s.thickness.n === 0) out.push('No thickness measurements.');
  else {
    out.push(table(['Measure', 'Value'], thicknessRows(s.thickness)));
    const below = result.thickness
      .filter((t) => t.position === 'below' && t.band)
      .sort((a, b) => b.band!.low - b.record.iceCm - (a.band!.low - a.record.iceCm))
      .slice(0, worst);
    if (below.length) {
      out.push('');
      out.push(`### Worst misses below the band`);
      out.push('');
      out.push(
        table(
          ['Lake', 'Date', 'Measured', 'Band (low–mid–high)', 'Short by'],
          below.map((t) => [
            lakeLabel(t.record),
            t.record.date,
            `${t.record.iceCm} cm`,
            bandText(t),
            `${(t.band!.low - t.record.iceCm).toFixed(1)} cm`,
          ]),
        ),
      );
    }
    const bigErr = result.thickness
      .filter((t) => t.errorCm !== null)
      .sort((a, b) => Math.abs(b.errorCm!) - Math.abs(a.errorCm!))
      .slice(0, worst);
    if (bigErr.length) {
      out.push('');
      out.push('### Largest errors');
      out.push('');
      out.push(
        table(
          ['Lake', 'Date', 'Measured', 'Band (low–mid–high)', 'Error'],
          bigErr.map((t) => [lakeLabel(t.record), t.record.date, `${t.record.iceCm} cm`, bandText(t), cm(t.errorCm)]),
        ),
      );
    }
  }

  out.push('');
  out.push('## Ice-on');
  out.push('');
  if (s.iceOn.n === 0) out.push('No ice-on dates.');
  else {
    out.push(table(['Measure', 'Value'], iceOnRows(s.iceOn)));
    // Lasting-ice dates (kind "lasting") are a second definition of ice-on; the summary above leaves them out too.
    const rows = result.iceOn
      .filter((o) => !o.noData && o.record.kind !== 'lasting')
      .sort((a, b) => Math.abs(b.errorDays ?? 9999) - Math.abs(a.errorDays ?? 9999))
      .slice(0, worst);
    if (rows.length) {
      out.push('');
      out.push('### Largest ice-on misses');
      out.push('');
      out.push(
        table(
          ['Lake', 'Observed', 'Early', 'Likely', 'Late', 'Error'],
          rows.map((o) => [
            lakeLabel(o.record),
            o.record.iceOn,
            o.early ?? '–',
            o.likely ?? 'no freeze',
            o.late ?? '–',
            days(o.errorDays),
          ]),
        ),
      );
    }
  }

  if (result.byLake.length > 1) {
    out.push('');
    out.push('## By lake');
    out.push('');
    out.push(
      table(
        ['Lake', 'Thickness n', 'Bias', 'MAE', 'Below band', 'Inside band', 'Ice-on n', 'Ice-on bias', 'Ice-on MAE'],
        result.byLake.map((l) => [
          l.name ? `${l.name} (${l.lakeId})` : l.lakeId,
          String(l.thickness.scored),
          cm(l.thickness.biasCm),
          abs(l.thickness.maeCm, 'cm'),
          pct(l.thickness.belowShare),
          pct(l.thickness.insideShare),
          String(l.iceOn.predicted),
          days(l.iceOn.biasDays),
          abs(l.iceOn.maeDays, 'd'),
        ]),
      ),
    );
  }

  if (result.failures.length) {
    out.push('');
    out.push('## Runs that failed');
    out.push('');
    const shown = result.failures.slice(0, worst * 2);
    out.push(
      table(
        ['Lake', 'Season from', 'Records', 'Reason'],
        shown.map((f) => [f.lakeId, f.season, String(f.records), clip(f.reason, 160)]),
      ),
    );
    if (result.failures.length > shown.length) {
      out.push('');
      out.push(`And ${result.failures.length - shown.length} more.`);
    }
  }

  if (result.skipped.length) {
    out.push('');
    out.push('## Rows skipped');
    out.push('');
    const counts = new Map<string, number>();
    for (const k of result.skipped) {
      const key = `${k.source}\u0000${k.reason}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    out.push(
      table(
        ['Source', 'Reason', 'Rows'],
        [...counts].map(([key, n]) => {
          const [src, reason] = key.split('\u0000');
          return [src, reason, String(n)];
        }),
      ),
    );
  }

  out.push('');
  return out.join('\n');
}
