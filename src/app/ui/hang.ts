// The example lakes: each one's ice hangs from the same water line, on one scale in inches, with the
// 4 inch line across all of them. A column is a button that opens its lake.
import { THRESHOLDS_CM } from '../../core/ice/params';
import { h, setVars } from './dom';
import { rowRange, type LakeRow } from './lakeRow';
import { HOME_WORDS, LAND_WORDS, ROW_ANSWER } from './words';

const TONE = { 'maybe-drill': 'drill', 'open-water': 'water', 'not-yet': 'stop' } as const;

/** The least depth the shared scale covers, cm (12 inches). */
const SCALE_MIN_CM = 30.48;

/** The depth at the end of the longest column, cm. */
export function sharedScale(rows: readonly { result: { high: number | null } | null }[]): number {
  return Math.max(SCALE_MIN_CM, ...rows.map((r) => (r.result?.high ?? 0) * 1.05));
}

export function lakeColumn(row: LakeRow, scaleCm: number, onOpen: () => void): HTMLLIElement {
  const r = row.result;
  const pct = (cm: number) => `${((cm / scaleCm) * 100).toFixed(2)}%`;
  const ice = h('span', { class: 'hang-ice', 'aria-hidden': 'true' },
    // A window that comes down from the water line over ice that stays in its place, so the ice grows at its lower end.
    h('span', { class: 'hang-grow' }, h('span', { class: 'hang-mass' }, h('span', { class: 'hang-low' }), h('span', { class: 'hang-high' }))));
  setVars(ice, { '--h-low': pct(r?.low ?? 0), '--h-high': pct(r?.high ?? 0) });
  const b = h('button', { type: 'button', class: 'hang-lake', 'data-tone': r ? TONE[r.verdict] : 'none' },
    h('span', { class: 'hang-name' }, h('strong', null, row.name), ' ', h('span', null, row.where)), ' ',
    ice,
    h('span', { class: 'hang-says' },
      h('span', { class: 'hang-range' }, r ? rowRange(r) : ''), ' ',
      h('span', { class: 'hang-answer' }, r ? ROW_ANSWER[r.verdict] : HOME_WORDS.noResult)),
  );
  setVars(b, { '--h-end-n': ((r?.high ?? 0) / scaleCm).toFixed(4) });
  b.addEventListener('click', onOpen);
  return h('li', null, b);
}

/** Fills the list and puts the 4 inch line at its depth. */
export function drawColumns(list: HTMLElement, line: HTMLElement, rows: readonly (LakeRow & { onOpen(): void })[]): void {
  const scale = sharedScale(rows);
  list.replaceChildren(...rows.map((r) => lakeColumn(r, scale, r.onOpen)));
  setVars(line, { '--h-min-n': (THRESHOLDS_CM.walk / scale).toFixed(4) });
}

/** The line across the columns with its name. */
export const minLine = (): HTMLElement => h('p', { class: 'hang-min' }, h('span', null, LAND_WORDS.min));
