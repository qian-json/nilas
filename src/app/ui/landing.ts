// The first part of the home screen: the ice from above with the search box on it, then the same ice cut
// open. Scrolling moves the camera down and passes the days of one winter, from the saved weather of
// Frame Lake. camera.ts says what each point of the scroll shows, and stage.ts draws it.
import { BEATS, depthToScreen, shownAt, viewAt, type ReplayDay, type Shown } from '../ice/camera';
import type { IceStage } from '../ice/stage';
import { THRESHOLDS_CM } from '../../core/ice/params';
import type { DayWeather, IceStory } from '../../core/types';
import { h, prefersStill, setText, setVars } from './dom';
import { addDays, dayLabel, rangeParts } from './format';
import { rowRange } from './lakeRow';
import { ANSWER_WORDS, LAND_WORDS } from './words';

export interface Landing {
  /** <section class="land">: the picture, and `top` over it. */
  el: HTMLElement;
  /** Gives the replay its winter. The lake opens from the last beat. */
  setStory(story: IceStory, weather: readonly DayWeather[], savedOn: string): void;
  dispose(): void;
}

/** The days the scroll passes: from the day before the first ice to the day of the answer. */
export function replayDays(story: IceStory, weather: readonly DayWeather[], until: string): ReplayDay[] {
  const mean = new Map(weather.map((w) => [w.date, w.tMean]));
  const first = story.days.find((d) => d.ice.high >= 0.5 && d.date <= until)?.date ?? until;
  const from = addDays(first, -1);
  return story.days
    .filter((d) => d.date >= from && d.date <= until)
    .map((d) => ({ date: d.date, ice: d.ice, snowOnTopCm: d.snowOnTopCm, tMean: mean.get(d.date) ?? null }));
}

/** "-21 °C (-6 °F)" with a minus sign. */
export function airText(c: number): string {
  const n = (x: number) => String(Math.round(x) || 0).replace('-', '\u2212');
  return LAND_WORDS.air(n(c), n(c * 1.8 + 32));
}

/** With less motion asked for, the camera does not travel: the page shows the top, then the cut. */
export function calmScroll(p: number): number {
  return p < (BEATS.down[0] + BEATS.down[1]) / 2 ? 0 : Math.max(p, BEATS.down[1]);
}

export function createLanding(top: HTMLElement, onOpen: () => void): Landing {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const when = h('p', { class: 'land-when' });
  const range = h('p', { class: 'land-range' });
  const air = h('p', { class: 'land-air' });
  const mark = (cls: string) => h('p', { class: `land-mark ${cls}` });
  const min = mark('min');
  min.append(h('strong', null, LAND_WORDS.min), h('span', null, LAND_WORDS.minSource));
  const low = mark('low');
  const high = mark('high');
  const open = h('button', { type: 'button', class: 'land-open' },
    h('span', { class: 'land-answer' }, LAND_WORDS.drill), h('span', { class: 'land-go' }, LAND_WORDS.openReplay));
  open.addEventListener('click', onOpen);
  const cut = h('div', { class: 'land-cut' },
    h('div', { class: 'land-day' }, h('h2', null, LAND_WORDS.replayTitle), when, range, air), min, low, high, open);
  const stageEl = h('div', { class: 'land-stage' }, canvas, cut);
  const el = h('section', { class: 'land' }, stageEl, top);

  let stage: IceStage | null = null;
  let days: ReplayDay[] = [];
  let disposed = false;
  let queued = 0;
  let wordsFor = -1;

  function words(s: Shown): void {
    const d = days[s.day];
    if (!d || s.day === wordsFor) return;
    wordsFor = s.day;
    const p = rangeParts(d.ice);
    setText(when, LAND_WORDS.estimateFor(dayLabel(d.date)));
    setText(range, p ? ANSWER_WORDS.inches(p.inLo, p.inHi) : rowRange({ verdict: 'open-water', low: null, high: null }));
    setText(air, d.tMean === null ? '' : airText(d.tMean));
    setText(low, p ? LAND_WORDS.low(p.inLo) : '');
    setText(high, p ? LAND_WORDS.high(p.inHi) : '');
    low.hidden = !p?.inLo;
    high.hidden = !p;
  }

  function update(): void {
    queued = 0;
    const box = el.getBoundingClientRect();
    const room = box.height - innerHeight;
    if (box.bottom < 0 || !stage) return;
    const raw = room > 0 ? Math.min(1, Math.max(0, -box.top / room)) : 0;
    const p = prefersStill() ? calmScroll(raw) : raw;
    const shown = shownAt(p, days);
    stage.draw({ view: viewAt(p), shown });
    words(shown);
    const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
    setVars(cut, {
      '--cut': Math.min(1, Math.max(0, (shown.cut - 0.8) / 0.2)).toFixed(3),
      '--y-low': pct(depthToScreen(shown.low)), '--y-high': pct(depthToScreen(shown.high)),
      '--drilled': shown.drill > 0.6 ? 1 : 0,
    });
    cut.inert = shown.cut < 0.9;
    open.inert = shown.drill <= 0.6;
  }
  const ask = () => { if (!queued) queued = requestAnimationFrame(update); };

  setVars(cut, { '--y-min': `${(depthToScreen(THRESHOLDS_CM.walk / 2.54) * 100).toFixed(2)}%`, '--cut': 0, '--drilled': 0 });
  cut.inert = true;

  /** Without the drawing, the still picture stays behind the search box and the cut is left out. */
  const flat = () => {
    if (disposed) return;
    stage?.dispose();
    stage = null;
    el.classList.add('flat');
  };
  void import('../ice/stage').then(({ createIceStage }) => {
    if (disposed) return;
    stage = createIceStage(canvas, flat);
    if (!stage) return flat();
    el.classList.add('drawn');
    update();
  }).catch((e: unknown) => { console.warn(e); flat(); });
  addEventListener('scroll', ask, { passive: true });
  addEventListener('resize', ask);

  return {
    el,
    setStory(story, weather, savedOn) {
      days = replayDays(story, weather, savedOn);
      wordsFor = -1;
      ask();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(queued);
      removeEventListener('scroll', ask);
      removeEventListener('resize', ask);
      stage?.dispose();
      stage = null;
    },
  };
}

