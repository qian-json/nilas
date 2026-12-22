// The day chart: one bar per day that hangs from the top of the ice, on a scale in inches, with the
// 4 inch line, today, and the forecast days on a tint. A tap, a drag on the plot, a sideways drag on
// the block or the arrow keys choose the day; the readout over the plot names it and gives its range.
import { THRESHOLDS_CM } from '../../core/ice/params';
import type { IceDay, IceStory } from '../../core/types';
import { h, setText } from './dom';
import type { NightWindow } from './flow';
import { dayAriaText, dayKind, dayLabel, dayLabelLong, dayLabelShort, rangeParts } from './format';
import { icon } from './icons';
import { ANSWER_WORDS, CHART_WORDS } from './words';

const CM_PER_IN = 2.54;
/** Horizontal drag on the ice: pixels per night. */
const PX_PER_NIGHT = 8;
/** Page Up / Page Down: days per step. */
const WEEK = 7;
/** Room around the plot, px: the depth labels, the word "Forecast", the dates. */
const PAD = { left: 40, right: 0, top: 24, bottom: 26 } as const;
/** The widest a bar gets, px. */
const BAR_MAX = 26;
/** Dates closer than this (px, centre to centre) are left out. */
const DATE_GAP = 62;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export interface ChartBar { i: number; x: number; w: number; low: number; high: number; forecast: boolean }
export interface ChartGeometry {
  /** The plot box, px. */
  plot: { x0: number; x1: number; y0: number; y1: number };
  slot: number;
  bars: ChartBar[];
  /** Depth labels: whole inches and their y. */
  ticks: { inches: number; y: number }[];
  /** y of the 4 inch line. */
  minimumY: number;
  /** x where the forecast starts, or null with no forecast days. */
  forecastX: number | null;
  /** Dates under the plot: the day index, the x and how the text is anchored. */
  dates: { i: number; x: number; anchor: 'start' | 'middle' | 'end'; today: boolean }[];
}

/** The chart for a window of days in a box of w by hgt px. Depth runs down, as in the block. */
export function chartGeometry(days: readonly IceDay[], win: NightWindow, w: number, hgt: number): ChartGeometry {
  const plot = { x0: PAD.left, x1: Math.max(PAD.left + 1, w - PAD.right), y0: PAD.top, y1: Math.max(PAD.top + 1, hgt - PAD.bottom) };
  const n = win.last - win.first + 1;
  const slot = (plot.x1 - plot.x0) / n;
  const shown = days.slice(win.first, win.last + 1);
  const deepestIn = Math.max(6, ...shown.map((d) => (d.frozen ? d.ice.high / CM_PER_IN : 0))) * 1.06;
  const y = (cm: number) => plot.y0 + (cm / CM_PER_IN / deepestIn) * (plot.y1 - plot.y0);
  const cx = (i: number) => plot.x0 + (i - win.first + 0.5) * slot;
  const barW = Math.min(BAR_MAX, Math.max(1, slot - (slot > 6 ? 2 : slot > 3 ? 1 : 0)));

  const step = deepestIn > 40 ? 12 : deepestIn > 14 ? 8 : 4;
  const ticks: ChartGeometry['ticks'] = [];
  for (let t = 0; t <= deepestIn; t += step) ticks.push({ inches: t, y: y(t * CM_PER_IN) });
  if (!ticks.some((t) => t.inches === 4)) ticks.splice(1, 0, { inches: 4, y: y(THRESHOLDS_CM.walk) });

  // Today first, then the two ends, then the weeks between, each only where there is room.
  const dates: ChartGeometry['dates'] = [];
  const add = (i: number) => {
    if (i < win.first || i > win.last) return;
    const c = cx(i);
    const half = DATE_GAP / 2 - 6;
    const anchor = c - half < plot.x0 ? 'start' : c + half > plot.x1 ? 'end' : 'middle';
    const x = anchor === 'start' ? plot.x0 : anchor === 'end' ? plot.x1 : c;
    const mid = anchor === 'start' ? x + half : anchor === 'end' ? x - half : x;
    const clear = dates.every((d) => {
      const m = d.anchor === 'start' ? d.x + half : d.anchor === 'end' ? d.x - half : d.x;
      return Math.abs(m - mid) >= DATE_GAP;
    });
    if (clear) dates.push({ i, x, anchor, today: i === win.today });
  };
  add(win.today);
  add(win.last);
  add(win.first);
  for (let i = win.today - WEEK; i > win.first; i -= WEEK) add(i);

  return {
    plot, slot, ticks,
    bars: shown.map((d, k) => ({
      i: win.first + k,
      x: cx(win.first + k) - barW / 2,
      w: barW,
      low: y(d.frozen ? Math.max(0, d.ice.low) : 0),
      high: y(d.frozen ? Math.max(0, d.ice.high) : 0),
      forecast: win.first + k > win.today,
    })),
    minimumY: y(THRESHOLDS_CM.walk),
    forecastX: win.last > win.today ? plot.x0 + (win.today - win.first + 1) * slot : null,
    dates,
  };
}

/** The day under a pointer at x px from the left of the chart. */
export function dayAtX(g: Pick<ChartGeometry, 'plot' | 'slot'>, win: NightWindow, x: number): number {
  return clamp(win.first + Math.floor((x - g.plot.x0) / g.slot), win.first, win.last);
}

/** The sentence under the heading: what the forecast does to the ice by its last day. Null without forecast days. */
export function trendText(story: IceStory, win: NightWindow): string | null {
  const now = story.days[win.today];
  const end = story.days[win.last];
  if (!now || !end || win.last <= win.today) return null;
  const date = dayLabel(end.date);
  const p = end.frozen ? rangeParts(end.ice) : null;
  if (!p) return CHART_WORDS.trend('gone', date, '');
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

/** The chart as SVG markup. Colours come from the classes in base.css. isToday: the day of the answer is the viewer's today. */
export function chartSvg(g: ChartGeometry, days: readonly IceDay[], w: number, hgt: number, isToday = true): string {
  const { x0, x1, y0, y1 } = g.plot;
  const out: string[] = [];
  if (g.forecastX !== null) {
    out.push(`<rect class="fc-zone" x="${r(g.forecastX)}" y="${y0}" width="${r(x1 - g.forecastX)}" height="${r(y1 - y0)}"/>`);
    out.push(`<text class="fc-word" x="${x1}" y="${y0 - 9}" text-anchor="end">${CHART_WORDS.forecast}</text>`);
  }
  for (const t of g.ticks) {
    const isMin = t.inches === 4;
    if (!isMin) out.push(`<line class="${t.inches === 0 ? 'surface' : 'grid'}" x1="${x0}" x2="${x1}" y1="${r(t.y)}" y2="${r(t.y)}"/>`);
    out.push(`<text class="${isMin ? 'tick min' : 'tick'}" x="${x0 - 8}" y="${r(t.y + 5)}" text-anchor="end">${t.inches} in</text>`);
  }
  // Narrow bars share one stepped edge at the high estimate; wide bars have an edge each.
  const joined = g.slot < 10;
  for (const b of g.bars) {
    if (b.high <= y0) continue;
    const c = b.forecast ? ' fc' : '';
    out.push(`<rect class="high${c}" x="${r(b.x)}" y="${y0}" width="${r(b.w)}" height="${r(b.high - y0)}"/>`);
    out.push(`<rect class="edge${c}" x="${r(joined ? b.x + (b.w - g.slot) / 2 : b.x)}" y="${r(b.high - 1)}" width="${r(joined ? g.slot : b.w)}" height="2"/>`);
    if (b.low > y0) out.push(`<rect class="low${c}" x="${r(b.x)}" y="${y0}" width="${r(b.w)}" height="${r(b.low - y0)}"/>`);
  }
  out.push(`<line class="minimum" x1="${x0}" x2="${x1}" y1="${r(g.minimumY)}" y2="${r(g.minimumY)}"/>`);
  for (const d of g.dates) {
    const text = d.today && isToday ? CHART_WORDS.today : dayLabelShort(days[d.i].date);
    out.push(`<text class="${d.today ? 'date today' : 'date'}" x="${r(d.x)}" y="${hgt - 5}" text-anchor="${d.anchor}">${text}</text>`);
  }
  return `<svg width="${w}" height="${hgt}" viewBox="0 0 ${w} ${hgt}" aria-hidden="true" focusable="false">${out.join('')}</svg>`;
}

export interface DayChart {
  /** <section class="days">. */
  el: HTMLElement;
  /** The chosen day, as an index into story.days. */
  value(): number;
  /**
   * Draws the window and chooses the day of the answer. Does not call onDay.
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
  const readout = h('p', { class: 'readout' }, when, ' ', inches, ' ', cm);
  const todayText = h('span');
  const today = h('button', { type: 'button', class: 'to-today', hidden: '' }, icon('close'), todayText);
  const svg = h('div', { class: 'chart-svg', 'aria-hidden': 'true' });
  const cursor = h('span', { class: 'cursor', 'aria-hidden': 'true' });
  const slider = h('input', { type: 'range', min: '0', max: '0', step: '1', value: '0', 'aria-label': CHART_WORDS.control });
  const plot = h('div', { class: 'chart-plot' }, svg, cursor, slider);
  const el = h('section', { class: 'days', 'aria-labelledby': id },
    h('h2', { id }, CHART_WORDS.heading), trend,
    h('div', { class: 'readout-row' }, readout, today), plot,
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
    svg.innerHTML = chartSvg(geo, story.days, w, hgt, story.days[win.today]?.date === day);
    place();
  }

  function place(): void {
    if (!geo || !win) return;
    const b = geo.bars[chosen - win.first];
    if (!b) return;
    cursor.style.transform = `translateX(${r(b.x + b.w / 2)}px)`;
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
  plot.addEventListener('pointerdown', (e) => {
    if (!win || !e.isPrimary || e.button !== 0) return;
    onPlot = true;
    plot.setPointerCapture(e.pointerId);
    atPointer(e);
  });
  plot.addEventListener('pointermove', (e) => {
    if (onPlot) atPointer(e);
  });
  const endPlot = () => (onPlot = false);
  plot.addEventListener('pointerup', endPlot);
  plot.addEventListener('pointercancel', endPlot);

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(draw) : null;
  ro?.observe(plot);

  return {
    el,
    value: () => chosen,
    setStory(s, w, realToday) {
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
      setText(when, `${CHART_WORDS.readoutDay(kind, kind === 'today' ? dayLabel(d.date) : dayLabelLong(d.date))}:`);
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
