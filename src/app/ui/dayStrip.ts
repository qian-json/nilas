// The day strip: one bar per night (low to high estimate) under a real range input, with the
// 4-inch line, today's mark and the forecast zone. Sideways drags on the ice move it too.
import { THRESHOLDS_CM } from '../../core/ice/params';
import type { IceStory } from '../../core/types';
import { h, setVars } from './dom';
import type { NightWindow } from './flow';
import { dayLabel } from './format';
import { WORDS } from './words';

/** Horizontal drag on the ice: pixels per night. */
const PX_PER_NIGHT = 8;
/** Page Up / Page Down on the slider: nights per step. */
const WEEK = 7;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const pct = (x: number) => `${(x * 100).toFixed(3)}%`;

export interface DayStrip {
  el: HTMLDivElement;
  /** The chosen night, as an index into story.days. */
  value(): number;
  /** Builds the bars for the window and chooses today. Does not call onDay. */
  setStory(story: IceStory, win: NightWindow): void;
  clear(): void;
  /** Marks night i as chosen; ariaText, if given, becomes the slider's spoken value. */
  mark(i: number, ariaText: string | null): void;
  /** True while a drag on the ice is moving the strip. */
  dragging(): boolean;
  /** Lets sideways drags on el move through the nights. Drags that start in skip are ignored. */
  dragOn(el: HTMLElement, skip: string): void;
}

/** onDay runs whenever the person chooses another night. */
export function createDayStrip(onDay: (i: number) => void): DayStrip {
  const nights = h('div', { class: 'nights', 'aria-hidden': 'true' });
  const marks = h('div', { class: 'marks', 'aria-hidden': 'true' });
  const scrub = h('input', { type: 'range', min: '0', max: '0', step: '1', value: '0', 'aria-label': WORDS.night });
  const el = h('div', { class: 'strip', hidden: '' }, nights, scrub, marks);
  let win: NightWindow | null = null;
  let drag: { id: number; x: number; from: number } | null = null;

  function moveTo(i: number): void {
    if (!win) return;
    const v = clamp(i, win.first, win.last);
    if (String(v) === scrub.value) return;
    scrub.value = String(v);
    onDay(v);
  }

  scrub.addEventListener('input', () => onDay(Number(scrub.value)));
  scrub.addEventListener('keydown', (e) => {
    const step = e.key === 'PageUp' ? WEEK : e.key === 'PageDown' ? -WEEK : 0;
    if (!step || !win) return;
    e.preventDefault();
    moveTo(Number(scrub.value) + step);
  });

  function build(story: IceStory, w: NightWindow): void {
    const span = w.last - w.first;
    const slice = story.days.slice(w.first, w.last + 1);
    const top = Math.max(THRESHOLDS_CM.walk * 1.5, ...slice.map((d) => (d.frozen ? d.ice.high : 0)));
    const x = (i: number) => (span > 0 ? (i - w.first) / span : 0.5);
    setVars(el, { '--bar': pct(Math.min(0.7 / (span + 1), 0.04)), '--walk': pct(THRESHOLDS_CM.walk / top) });

    const bars = slice.map((d, k) => {
      const i = w.first + k;
      const cls = ['n', d.forecast ? 'fc' : '', i === w.today ? 'now' : ''].filter(Boolean).join(' ');
      const bar = h('span', { class: cls });
      const hi = d.frozen ? clamp(d.ice.high / top, 0, 1) : 0;
      const lo = d.frozen ? clamp(d.ice.low / top, 0, 1) : 0;
      setVars(bar, { '--x': pct(x(i)), '--hi': pct(hi), '--lo': pct(hi > 0 ? lo / hi : 0) });
      return bar;
    });
    const zone = w.last > w.today ? h('span', { class: 'fc-zone' }) : null;
    if (zone) setVars(zone, { '--from': pct(x(w.today + 0.5)) });
    nights.replaceChildren(...bars, h('span', { class: 'walk' }), ...(zone ? [zone] : []));

    const todayMark = h('span', { class: 'm-today' }, WORDS.today);
    setVars(todayMark, { '--x': pct(x(w.today)) });
    const kids: HTMLElement[] = [todayMark];
    if (x(w.today) > 0.3) kids.push(h('span', { class: 'm-first' }, dayLabel(story.days[w.first].date)));
    if (zone) {
      const fc = h('span', { class: 'm-fc' }, WORDS.forecast);
      setVars(fc, { '--from': pct(x(w.today + 0.5)) });
      kids.push(fc);
    }
    marks.replaceChildren(...kids);
  }

  return {
    el,
    value: () => Number(scrub.value),
    setStory(story, w) {
      win = w;
      scrub.min = String(w.first);
      scrub.max = String(w.last);
      scrub.value = String(w.today);
      scrub.disabled = w.last <= w.first;
      build(story, w);
      el.hidden = false;
    },
    clear() {
      win = null;
      el.hidden = true;
    },
    mark(i, ariaText) {
      for (const on of nights.querySelectorAll('.on')) on.classList.remove('on');
      if (win) nights.children[i - win.first]?.classList.add('on');
      if (ariaText !== null) scrub.setAttribute('aria-valuetext', ariaText);
    },
    dragging: () => drag !== null,
    dragOn(target, skip) {
      target.addEventListener('pointerdown', (e) => {
        if (!win || scrub.disabled || !e.isPrimary || e.button !== 0) return;
        if ((e.target as Element | null)?.closest(skip)) return;
        drag = { id: e.pointerId, x: e.clientX, from: Number(scrub.value) };
        target.setPointerCapture(e.pointerId);
        target.classList.add('dragging');
      });
      target.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        moveTo(drag.from + Math.round((e.clientX - drag.x) / PX_PER_NIGHT));
      });
      const end = (e: PointerEvent) => {
        if (!drag || e.pointerId !== drag.id) return;
        drag = null;
        target.classList.remove('dragging');
      };
      target.addEventListener('pointerup', end);
      target.addEventListener('pointercancel', end);
    },
  };
}
