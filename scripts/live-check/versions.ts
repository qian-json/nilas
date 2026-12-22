// Compares live-check results from several model versions run on the same
// observations and the same saved weather: one table row per version, and every
// band and answer that changed from one version to the next.
// The command line is write-report.ts --versions.
import type { Verdict } from '../../src/core/types';
import type { RowResult } from './check';
import { ANSWER, HELD_BACK, band, day } from './report';
import type { ResultFile } from './run';

export interface VersionEntry {
  /** What this version adds, in a few words, for example "review step added". */
  label: string;
  result: ResultFile;
}

export interface VersionRow {
  label: string;
  commit: string;
  coreHash: string;
  summary: ResultFile['summary'];
  /** The answer on the run date, counted over the lake sites Nilas ran for. */
  runDateAnswers: Record<Verdict, number>;
  lakesRun: number;
  /** Rows (of every status that has a band) whose band changed from the previous version; null for the first. */
  bandsChanged: number | null;
  /** Rows whose answer on the day changed from the previous version; null for the first. */
  answersChanged: number | null;
}

export interface RowChange {
  id: string;
  lakeName: string | null;
  date: string;
  measuredCm?: number;
  before: RowResult['onDay'];
  after: RowResult['onDay'];
  bandChanged: boolean;
  answerChanged: boolean;
  /** The answer stayed held back, but for another reason. Only when both result files record a reason. */
  reasonChanged: boolean;
}

const sameBand = (a: RowResult['onDay'], b: RowResult['onDay']) =>
  !!a && !!b && a.band.low === b.band.low && a.band.mid === b.band.mid && a.band.high === b.band.high;

/**
 * The reason two results cannot be compared row by row, or null if they can:
 * the same run date, observations, saved weather and row ids, in the same order.
 */
export function notComparable(a: ResultFile, b: ResultFile): string | null {
  if (a.runDate !== b.runDate) return `run dates differ (${a.runDate}, ${b.runDate})`;
  if (a.run.observationsFile !== b.run.observationsFile) return 'observation files differ';
  if (a.run.weatherCache !== b.run.weatherCache) return 'saved weather folders differ';
  if (b.run.weatherRequests.network > 0) return `the later run fetched ${b.run.weatherRequests.network} weather replies from the network`;
  const ids = (r: ResultFile) => r.rows.map((x) => x.id).join('\n');
  if (ids(a) !== ids(b)) return 'the observation rows differ';
  return null;
}

/** Every row whose band or answer on the day differs between two comparable results. */
export function rowChanges(before: ResultFile, after: ResultFile): RowChange[] {
  const why = notComparable(before, after);
  if (why) throw new Error(`cannot compare: ${why}`);
  const out: RowChange[] = [];
  after.rows.forEach((r, i) => {
    const b = before.rows[i];
    if (!b.onDay && !r.onDay) return;
    const bandChanged = !sameBand(b.onDay, r.onDay);
    const answerChanged = b.onDay?.verdict !== r.onDay?.verdict;
    const reasonChanged = !answerChanged && !!b.onDay?.heldBack && !!r.onDay?.heldBack && b.onDay.heldBack !== r.onDay.heldBack;
    if (!bandChanged && !answerChanged && !reasonChanged) return;
    out.push({
      id: r.id,
      lakeName: r.lakeName,
      date: r.date,
      ...(r.measuredCm !== undefined ? { measuredCm: r.measuredCm } : {}),
      before: b.onDay,
      after: r.onDay,
      bandChanged,
      answerChanged,
      reasonChanged,
    });
  });
  return out;
}

export function versionRows(entries: VersionEntry[]): VersionRow[] {
  return entries.map((e, i) => {
    const res = e.result;
    const runDateAnswers: Record<Verdict, number> = { 'open-water': 0, 'not-yet': 0, 'maybe-drill': 0 };
    for (const l of res.lakes) if (l.verdictOnRunDate) runDateAnswers[l.verdictOnRunDate]++;
    const changes = i === 0 ? null : rowChanges(entries[i - 1].result, res);
    return {
      label: e.label,
      commit: res.stamp.commit,
      coreHash: res.stamp.coreHash,
      summary: res.summary,
      runDateAnswers,
      lakesRun: res.counts.lakesRun,
      bandsChanged: changes ? changes.filter((c) => c.bandChanged).length : null,
      answersChanged: changes ? changes.filter((c) => c.answerChanged).length : null,
    };
  });
}

function answerText(o: RowResult['onDay'], before?: RowResult['onDay']): string {
  if (!o) return 'no answer';
  if (o.heldBack) return `${ANSWER[o.verdict]} (held back: ${HELD_BACK[o.heldBack]})`;
  // Result files written before the reason was recorded have no heldBack field.
  if (o.verdict === 'not-yet' && before?.verdict === 'maybe-drill' && sameBand(before, o))
    return `${ANSWER[o.verdict]} (the result file of this version does not record why)`;
  return ANSWER[o.verdict];
}

function changeLine(c: RowChange): string {
  const what = c.measuredCm !== undefined ? `${c.measuredCm} cm measured` : 'freeze-up or open report';
  const parts: string[] = [];
  if (c.bandChanged) parts.push(`band from ${c.before ? band(c.before.band) : 'none'} to ${c.after ? band(c.after.band) : 'none'}`);
  if (c.answerChanged) parts.push(`answer from ${answerText(c.before)} to ${answerText(c.after, c.before)}`);
  if (c.reasonChanged && c.before?.heldBack && c.after?.heldBack)
    parts.push(`answer stays ${ANSWER[c.after.verdict]}, held back now because ${HELD_BACK[c.after.heldBack]} (before: ${HELD_BACK[c.before.heldBack]})`);
  return `- ${c.lakeName ?? c.id}, ${day(c.date)} (${what}): ${parts.join('; ')}.`;
}

const short = (s: string, n: number) => s.slice(0, n);

/** The markdown section: the table, then for each version every row that changed. */
export function renderVersions(entries: VersionEntry[]): string[] {
  if (entries.length === 0) return [];
  const rows = versionRows(entries);
  const first = entries[0].result;
  const L: string[] = [];
  L.push('## Model versions on the same weather');
  L.push('');
  L.push(
    `Each row is one model version, run as of ${day(first.runDate)} on the same ${first.rows.length} observations and the same saved Open-Meteo replies (${first.run.weatherCache}), with no network requests. ` +
      'A change between rows comes from the model code alone. "Changed" counts the rows whose band, or whose answer on the day, differs from the row above.',
  );
  L.push('');
  L.push(
    '| Model version | Commit | src/core sha1 | Ice-on in window (dangerous, cautious) | Open lake shown open | Thickness: in band, below low, above high | Answer on the day: match, cautious, dangerous, same advice | Answers on the run date: open water, not yet, drill and measure | Bands changed | Answers changed |',
  );
  L.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    const s = r.summary;
    const a = r.runDateAnswers;
    L.push(
      `| ${[
        r.label,
        `\`${short(r.commit, 7)}\``,
        `\`${short(r.coreHash, 12)}\``,
        `${s.iceOn.hit} of ${s.iceOn.scored} (${s.iceOn.dangerous}, ${s.iceOn.cautious})`,
        `${s.open.hit} of ${s.open.scored}`,
        `${s.thickness.inBand}, ${s.thickness.belowLow}, ${s.thickness.aboveHigh} of ${s.thickness.scored}`,
        `${s.verdict.match}, ${s.verdict.cautious}, ${s.verdict.dangerous}, ${s.verdict['same-advice']} of ${s.verdict.scored}`,
        `${a['open-water']}, ${a['not-yet']}, ${a['maybe-drill']} of ${r.lakesRun}`,
        r.bandsChanged === null ? 'first row' : String(r.bandsChanged),
        r.answersChanged === null ? 'first row' : String(r.answersChanged),
      ].join(' | ')} |`,
    );
  }
  L.push('');
  for (let i = 1; i < entries.length; i++) {
    const changes = rowChanges(entries[i - 1].result, entries[i].result);
    L.push(`### ${entries[i].label} (\`${short(entries[i].result.stamp.commit, 7)}\`): what changed`);
    L.push('');
    if (changes.length === 0) L.push('No band, no answer and no held-back reason changed on any observation.');
    else L.push(...changes.map(changeLine));
    L.push('');
  }
  return L;
}
