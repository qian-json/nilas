// The day chart: the ice hangs from the water line and grows down the page, on a scale in inches. Full
// colour goes down to the low estimate, the pale part from the low to the high one, and a line follows
// the middle one. The forecast days are lighter and named. A handle under the plot moves through the
// days by touch, mouse or arrow keys; the readout right over the plot names the day and gives its range.
// The sentence about the forecast comes after the plot, so the plot stays close to the block it moves.
import { NAME } from '../../brand';
import { THRESHOLDS_CM } from '../../core/ice/params';
import type { IceDay, IceStory } from '../../core/types';
import { h, setText } from './dom';
import type { NightWindow } from './flow';
import { dayAriaText, dayKind, dayLabel, dayLabelLong, dayLabelShort, rangeParts } from './format';
import { ANSWER_WORDS, CHART_WORDS } from './words';

const CM_PER_IN = 2.54;
/** Horizontal drag on the ice: pixels per night. */
const PX_PER_NIGHT = 8;
/** Page Up / Page Down: days per step. */
const WEEK = 7;
/** Room around the plot, px: the depth labels, the word "Forecast", the handle and the dates. */
const PAD = { left: 44, right: 0, top: 26, bottom: 52 } as const;
/** From this width the right side carries the same depths in centimetres. */
const CM_AXIS_FROM = 480;
const CM_AXIS = 52;
/** The first and last day stand in from the plot's ends, px, so the handle stays inside. */
const INSET = 15;
/** Dates closer than this (px, centre to centre) are left out. */
const DATE_GAP = 62;
/** The room the name of the 4 inch line needs, px. */
const NAME_BOX = { w: 106, h: 20 } as const;
/** A finger moves this far sideways, px, before it moves the day. A finger that scrolls the page moves nothing. */
const TOUCH_SLOP = 5;
/** This many days without ice end one spell of ice; the chart starts at the last spell. */
const GAP_DAYS = 14;
/** Days before today on a lake where only the forecast has ice. */
const LEAD_DAYS = 3;

/** Words that only the chart uses: its key and the name on the red line. */
export const CHART_KEY = {
  range: 'Low to high estimate',
  middle: 'Middle estimate',
  minimum: 'DNR minimum',
  /** Under the heading when the ice appears in the forecast. amount: "0 to 2 inches". */
  firstIce: (first: string, last: string, amount: string) => `${NAME} estimates the first ice on ${first} and ${amount} by ${last}.`,
} as const;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * The days the chart draws: the ice on the lake now, from the day before it formed, and the forecast.
 * Older ice that melted 14 days or more before is left out, and so are the weeks before any ice.
 */
export function chartWindow(days: readonly IceDay[], win: NightWindow): NightWindow {
  let first = -1;
  for (let i = win.today, bare = 0; i >= 0 && bare < GAP_DAYS; i--) {
    if (days[i]?.frozen) {
      first = i;
      bare = 0;
    } else bare++;
  }
  const from = first < 0 ? win.today - LEAD_DAYS : first - 1;
  return { first: clamp(from, 0, win.today), today: win.today, last: win.last };
}

/** One day: its x and the y of the three estimates. A day without ice has all three on the water line. */
export interface ChartPoint { i: number; x: number; low: number; mid: number; high: number }
export interface ChartGeometry {
  /** The plot box, px. */
  plot: { x0: number; x1: number; y0: number; y1: number };
  /** x of the first day, and px per day. */
  start: number;
  step: number;
  points: ChartPoint[];
  /** Depth labels: whole inches and their y. */
  ticks: { inches: number; y: number }[];
  /** True when the plot has room for centimetres on the right. */
  cmAxis: boolean;
  /** y of the 4 inch line. */
  minimumY: number;
  /** Where the name of the 4 inch line stands: the end it is at, and its baseline. */
  name: { x: number; y: number; anchor: 'start' | 'end' };
  todayX: number;
  /** Dates under the plot: the day index, the x and how the text is anchored. */
  dates: { i: number; x: number; anchor: 'start' | 'middle' | 'end'; today: boolean }[];
}

/** The chart for a window of days in a box of w by hgt px. Depth runs down, as in the block. */
export function chartGeometry(days: readonly IceDay[], win: NightWindow, w: number, hgt: number): ChartGeometry {
  const cmAxis = w >= CM_AXIS_FROM;
  const x0 = PAD.left;
  const x1 = Math.max(x0 + 2 * INSET + 1, w - (cmAxis ? CM_AXIS : PAD.right));
  const plot = { x0, x1, y0: PAD.top, y1: Math.max(PAD.top + 1, hgt - PAD.bottom) };
  const shown = days.slice(win.first, win.last + 1);
  const start = x0 + INSET;
  const step = (x1 - x0 - 2 * INSET) / Math.max(1, shown.length - 1);
  const x = (i: number) => start + (i - win.first) * step;

  const deepestIn = Math.max(6, ...shown.map((d) => (d.frozen ? d.ice.high / CM_PER_IN : 0))) * 1.06;
  const y = (cm: number) => plot.y0 + (cm / CM_PER_IN / deepestIn) * (plot.y1 - plot.y0);
  const points = shown.map((d, k): ChartPoint => {
    const low = d.frozen ? Math.max(0, d.ice.low) : 0;
    const high = d.frozen ? Math.max(low, d.ice.high) : 0;
    const mid = !d.frozen ? 0 : Number.isFinite(d.ice.mid) ? clamp(d.ice.mid, low, high) : (low + high) / 2;
    return { i: win.first + k, x: x(win.first + k), low: y(low), mid: y(mid), high: y(high) };
  });

  const every = deepestIn > 40 ? 12 : deepestIn > 14 ? 8 : 4;
  const ticks: ChartGeometry['ticks'] = [];
  for (let t = 0; t <= deepestIn; t += every) ticks.push({ inches: t, y: y(t * CM_PER_IN) });
  if (!ticks.some((t) => t.inches === 4)) ticks.splice(1, 0, { inches: 4, y: y(THRESHOLDS_CM.walk) });

  // Today first, then whole weeks back from it at one even step, then the two ends where there is room.
  const dates: ChartGeometry['dates'] = [];
  const half = DATE_GAP / 2 - 6;
  const middleOf = (d: Pick<ChartGeometry['dates'][number], 'x' | 'anchor'>) => (d.anchor === 'start' ? d.x + half : d.anchor === 'end' ? d.x - half : d.x);
  const add = (i: number) => {
    const c = x(i);
    const anchor = c - half < x0 ? 'start' : c + half > x1 ? 'end' : 'middle';
    const at = { i, x: anchor === 'start' ? x0 : anchor === 'end' ? x1 : c, anchor, today: i === win.today } as const;
    if (dates.every((d) => Math.abs(middleOf(d) - middleOf(at)) >= DATE_GAP)) dates.push(at);
  };
  add(win.today);
  const weeks = Math.max(1, Math.ceil(DATE_GAP / (WEEK * step))) * WEEK;
  for (let i = win.today - weeks; i >= win.first; i -= weeks) add(i);
  add(win.last);
  add(win.first);

  const minimumY = y(THRESHOLDS_CM.walk);
  const todayX = x(win.today);
  return { plot, start, step, points, ticks, cmAxis, minimumY, name: nameSpot(points, plot, minimumY, todayX), todayX, dates };
}

/** The place on the red line (an end, or left of today; over or under it) where the fewest drawn lines run through its name. */
function nameSpot(points: readonly ChartPoint[], plot: ChartGeometry['plot'], lineY: number, todayX: number): ChartGeometry['name'] {
  let best: ChartGeometry['name'] | null = null;
  let least = Infinity;
  const spots = [
    { anchor: 'start', xa: plot.x0 + 6 },
    { anchor: 'end', xa: plot.x1 - 6 - NAME_BOX.w },
    { anchor: 'end', xa: todayX - 8 - NAME_BOX.w },
  ] as const;
  for (const { anchor, xa } of spots) for (const under of [true, false]) {
    if (xa < plot.x0) continue;
    const top = under ? lineY + 2 : lineY - 2 - NAME_BOX.h;
    if (top < plot.y0 || top + NAME_BOX.h > plot.y1) continue;
    // Today's line would cut the word in two, so that counts most.
    let hits = todayX > xa && todayX < xa + NAME_BOX.w ? 20 : 0;
    for (let sx = xa; sx <= xa + NAME_BOX.w; sx += 8) {
      const n = points.findIndex((p) => p.x >= sx);
      if (n < 1) continue;
      const a = points[n - 1];
      const b = points[n];
      const f = (sx - a.x) / (b.x - a.x);
      for (const k of ['mid', 'high'] as const) {
        const v = a[k] + (b[k] - a[k]) * f;
        if (v > plot.y0 && v > top && v < top + NAME_BOX.h) hits++;
      }
    }
    if (hits < least) {
      least = hits;
      best = { anchor, x: anchor === 'start' ? xa : xa + NAME_BOX.w, y: under ? lineY + 17 : lineY - 7 };
    }
  }
  return best ?? { anchor: 'start', x: plot.x0 + 6, y: lineY + 17 };
}

/** The day nearest to a pointer at x px from the left of the chart. */
export function dayAtX(g: Pick<ChartGeometry, 'start' | 'step'>, win: NightWindow, x: number): number {
  return clamp(win.first + Math.round((x - g.start) / g.step), win.first, win.last);
}

/** The sentence under the heading: what the forecast does to the ice by its last day. Null without forecast days. */
export function trendText(story: IceStory, win: NightWindow): string | null {
  const now = story.days[win.today];
  const end = story.days[win.last];
  if (!now || !end || win.last <= win.today) return null;
  const date = dayLabel(end.date);
  const p = end.frozen ? rangeParts(end.ice) : null;
  if (!p) return now.frozen ? CHART_WORDS.trend('gone', date, '') : null;
  if (!now.frozen) {
    const first = story.days.slice(win.today, win.last + 1).find((d) => d.frozen) ?? end;
    return CHART_KEY.firstIce(dayLabel(first.date), date, ANSWER_WORDS.inches(p.inLo, p.inHi));
  }
  // The middle of the band moves by half an inch or more, or the ice is about the same.
  const mean = (d: IceDay) => (d.frozen ? (d.ice.low + d.ice.high) / 2 : 0);
  const change = mean(end) - mean(now);
  const way = change >= CM_PER_IN / 2 ? 'thicker' : change <= -CM_PER_IN / 2 ? 'thinner' : 'same';
  return CHART_WORDS.trend(way, date, ANSWER_WORDS.inches(p.inLo, p.inHi));
}

/** The range of a day for the readout: "2 to 9 inches" and "(5 to 23 cm)", or "No ice". */
export function readoutText(day: IceDay): { inches: string; cm: string } {
  const p = day.frozen ? rangeParts(day.ice) : null;
  if (p) return { inches: ANSWER_WORDS.inches(p.inLo, p.inHi), cm: `(${ANSWER_WORDS.cm(p.cmLo, p.cmHi)})` };
  if (day.frozen && day.ice.high > 0) return { inches: ANSWER_WORDS.traceInches, cm: `(${ANSWER_WORDS.traceCm})` };
  return { inches: CHART_WORDS.noIce, cm: '' };
}

const r = (x: number) => Math.round(x * 10) / 10;
const line = (ps: readonly ChartPoint[], k: 'low' | 'mid' | 'high') => ps.map((p, n) => `${n ? 'L' : 'M'}${r(p.x)} ${r(p[k])}`).join('');
/** The area between two depths, or from the water line down when top is null. */
const area = (ps: readonly ChartPoint[], top: 'low' | null, bottom: 'low' | 'high', y0: number) =>
  `${line(ps, bottom)}${[...ps].reverse().map((p) => `L${r(p.x)} ${r(top ? p[top] : y0)}`).join('')}Z`;

/** The chart as SVG markup. Colours come from the classes in chart.css. isToday: the day of the answer is the viewer's today. */
export function chartSvg(g: ChartGeometry, days: readonly IceDay[], win: NightWindow, w: number, hgt: number, isToday = true): string {
  const { x0, x1, y0, y1 } = g.plot;
  const out: string[] = [];
  const across = (cls: string, y: number) => `<line class="${cls}" x1="${x0}" x2="${x1}" y1="${r(y)}" y2="${r(y)}"/>`;
  const cut = win.today - win.first;

  for (const t of g.ticks) if (t.inches !== 0 && t.inches !== 4) out.push(across('c-grid', t.y));
  // The two parts share today's point, so the ice runs on without a gap.
  for (const [ps, cls] of [[g.points.slice(0, cut + 1), ''], [g.points.slice(cut), ' c-fc']] as const) {
    if (ps.length < 2 || !ps.some((p) => p.high > y0)) continue;
    out.push(`<path class="c-low${cls}" d="${area(ps, null, 'low', y0)}"/>`);
    out.push(`<path class="c-range${cls}" d="${area(ps, 'low', 'high', y0)}"/>`);
    out.push(`<path class="c-high${cls}" d="${line(ps, 'high')}"/>`);
    out.push(`<path class="c-mid${cls}" d="${line(ps, 'mid')}"/>`);
  }
  out.push(across('c-water', y0));
  out.push(across('c-min', g.minimumY));
  out.push(`<text class="c-name" x="${r(g.name.x)}" y="${r(g.name.y)}" text-anchor="${g.name.anchor}">${CHART_KEY.minimum}</text>`);
  for (const t of g.ticks) {
    const cls = t.inches === 4 ? 'c-tick c-strong' : 'c-tick';
    out.push(`<text class="${cls}" x="${x0 - 8}" y="${r(t.y + 5)}" text-anchor="end">${t.inches} in</text>`);
    if (g.cmAxis) out.push(`<text class="c-tick" x="${x1 + 8}" y="${r(t.y + 5)}">${Math.round(t.inches * CM_PER_IN)} cm</text>`);
  }

  out.push(`<line class="c-today" x1="${r(g.todayX)}" x2="${r(g.todayX)}" y1="${y0 - 5}" y2="${y1}"/>`);
  if (win.last > win.today) {
    // The word starts at today's line, or ends at the last day when the forecast is narrow.
    const wide = x1 - g.todayX > 70;
    out.push(`<text class="c-fc-word" x="${r(wide ? g.todayX + 8 : x1)}" y="${y0 - 10}" text-anchor="${wide ? 'start' : 'end'}">${CHART_WORDS.forecast}</text>`);
  }
  for (const d of g.dates) {
    const text = d.today && isToday ? CHART_WORDS.today : dayLabelShort(days[d.i].date);
    out.push(`<text class="${d.today ? 'c-date c-strong' : 'c-date'}" x="${r(d.x)}" y="${hgt - 4}" text-anchor="${d.anchor}">${text}</text>`);
  }
  return `<svg width="${w}" height="${hgt}" viewBox="0 0 ${w} ${hgt}" aria-hidden="true" focusable="false">${out.join('')}</svg>`;
}

/** The handle: two arrowheads that point to the days on each side. */
const GRIP = '<svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true" focusable="false"><path d="M11 9.5L6.5 14l4.5 4.5M17 9.5l4.5 4.5-4.5 4.5"/></svg>';

export interface DayChart {
  /** <section class="days">. */
  el: HTMLElement;
  /** The chosen day, as an index into story.days. */
  value(): number;
  /**
   * Draws the ice on the lake now and the forecast (chartWindow), and chooses the day of the answer. Does not call onDay.
   * realToday: the viewer's date. When the answer is for another day (saved or sample weather), no text says "today".
   */
  setStory(story: IceStory, win: NightWindow, realToday: string): void;
  clear(): void;
  /** Marks day i as chosen and writes the readout. */
  mark(i: number): void;
  /** True while a drag is moving the day. */
  dragging(): boolean;
  /** Lets sideways drags on el move through the days. */
  dragOn(el: HTMLElement): void;
  dispose(): void;
}

let nextId = 0;

/** onDay runs whenever the person chooses another day. */
export function createDayChart(onDay: (i: number) => void): DayChart {
  const id = `days-${++nextId}`;
  const trend = h('p', { class: 'trend' });
  const when = h('span', { class: 'when' });
  const inches = h('span', { class: 'in' });
  const cm = h('span', { class: 'cm' });
  const readout = h('p', { class: 'readout' }, when, ' ', h('span', { class: 'ice-now' }, inches, ' ', cm));
  const todayText = h('span');
  const today = h('button', { type: 'button', class: 'to-today', hidden: '' }, todayText);
  const svg = h('div', { class: 'chart-svg', 'aria-hidden': 'true' });
  const atLow = h('span', { class: 'jaw' });
  const atHigh = h('span', { class: 'jaw' });
  const grip = h('span', { class: 'grip' });
  grip.innerHTML = GRIP;
  const scrub = h('div', { class: 'scrub', 'aria-hidden': 'true' }, atLow, atHigh, grip);
  const slider = h('input', { type: 'range', min: '0', max: '0', step: '1', value: '0', 'aria-label': CHART_WORDS.control });
  const plot = h('div', { class: 'chart-plot' }, svg, scrub, slider);
  const key = h('p', { class: 'chart-key', 'aria-hidden': 'true' },
    h('span', { class: 'k-range' }, CHART_KEY.range), ' ', h('span', { class: 'k-mid' }, CHART_KEY.middle));
  const el = h('section', { class: 'days', 'aria-labelledby': id },
    h('div', { class: 'days-head' }, h('h2', { id }, CHART_WORDS.heading), today),
    readout, plot, key, trend,
  );

  let win: NightWindow | null = null;
  let story: IceStory | null = null;
  let day = '';
  let geo: ChartGeometry | null = null;
  let chosen = 0;
  let drag: { id: number; x: number; from: number } | null = null;
  let onPlot = false;

  function moveTo(i: number): void {
    if (!win) return;
    const v = clamp(i, win.first, win.last);
    if (v === chosen) return;
    onDay(v);
  }

  function draw(): void {
    const w = plot.clientWidth;
    const hgt = plot.clientHeight;
    if (!story || !win || !w || !hgt) return;
    geo = chartGeometry(story.days, win, w, hgt);
    svg.innerHTML = chartSvg(geo, story.days, win, w, hgt, story.days[win.today]?.date === day);
    place();
  }

  function place(): void {
    if (!geo || !win) return;
    const p = geo.points[chosen - win.first];
    if (!p) return;
    scrub.style.transform = `translateX(${r(p.x)}px)`;
    atLow.style.transform = `translateY(${r(p.low)}px)`;
    atHigh.style.transform = `translateY(${r(p.high)}px)`;
    atLow.hidden = atHigh.hidden = p.high <= geo.plot.y0;
  }

  slider.addEventListener('input', () => moveTo(Number(slider.value)));
  slider.addEventListener('keydown', (e) => {
    const step = e.key === 'PageUp' ? WEEK : e.key === 'PageDown' ? -WEEK : 0;
    if (!step || !win) return;
    e.preventDefault();
    moveTo(chosen + step);
  });
  today.addEventListener('click', () => {
    if (win) moveTo(win.today);
    slider.focus({ preventScroll: true });
  });

  const atPointer = (e: PointerEvent) => {
    if (geo && win) moveTo(dayAtX(geo, win, e.clientX - plot.getBoundingClientRect().left));
  };
  // A mouse moves the day at once. A finger waits for a sideways move or a tap, so a swipe that scrolls
  // the page past the chart (the browser then sends pointercancel) leaves the day alone.
  let touch: { x: number; moved: boolean } | null = null;
  plot.addEventListener('pointerdown', (e) => {
    if (!win || !e.isPrimary || e.button !== 0) return;
    plot.setPointerCapture(e.pointerId);
    if (e.pointerType === 'mouse') {
      onPlot = true;
      atPointer(e);
    } else touch = { x: e.clientX, moved: false };
  });
  plot.addEventListener('pointermove', (e) => {
    if (touch && !touch.moved && Math.abs(e.clientX - touch.x) > TOUCH_SLOP) onPlot = touch.moved = true;
    if (onPlot && e.isPrimary) atPointer(e);
  });
  plot.addEventListener('pointerup', (e) => {
    if (!e.isPrimary) return;
    if (touch && !touch.moved) atPointer(e);
    if (touch || onPlot) slider.focus({ preventScroll: true });
    onPlot = false;
    touch = null;
  });
  plot.addEventListener('pointercancel', () => {
    onPlot = false;
    touch = null;
  });

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(draw) : null;
  ro?.observe(plot);

  return {
    el,
    value: () => chosen,
    setStory(s, given, realToday) {
      const w = chartWindow(s.days, given);
      story = s;
      win = w;
      day = realToday;
      const answerDay = s.days[w.today]?.date ?? realToday;
      setText(todayText, CHART_WORDS.backTo(answerDay === realToday ? null : dayLabel(answerDay)));
      chosen = w.today;
      slider.min = String(w.first);
      slider.max = String(w.last);
      slider.value = String(w.today);
      const t = trendText(s, w);
      setText(trend, t ?? '');
      trend.hidden = !t;
      draw();
    },
    clear() {
      story = null;
      win = null;
      geo = null;
      svg.innerHTML = '';
    },
    mark(i) {
      if (!story || !win) return;
      chosen = i;
      slider.value = String(i);
      const d = story.days[i];
      if (!d) return;
      const kind = dayKind(d, day);
      const text = readoutText(d);
      setText(when, CHART_WORDS.readoutDay(kind, kind === 'today' ? dayLabel(d.date) : dayLabelLong(d.date)));
      setText(inches, text.inches);
      setText(cm, text.cm);
      today.hidden = i === win.today;
      slider.setAttribute('aria-valuetext', dayAriaText(d, day));
      place();
    },
    dragging: () => drag !== null || onPlot,
    dragOn(target) {
      target.addEventListener('pointerdown', (e) => {
        if (!win || !e.isPrimary || e.button !== 0) return;
        drag = { id: e.pointerId, x: e.clientX, from: chosen };
        target.setPointerCapture(e.pointerId);
      });
      target.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        moveTo(drag.from + Math.round((e.clientX - drag.x) / PX_PER_NIGHT));
      });
      const end = (e: PointerEvent) => {
        if (drag && e.pointerId === drag.id) drag = null;
      };
      target.addEventListener('pointerup', end);
      target.addEventListener('pointercancel', end);
    },
    dispose: () => ro?.disconnect(),
  };
}
