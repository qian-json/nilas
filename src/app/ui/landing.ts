// The part of the home screen that shows why the thickness matters and how Nilas estimates it.
// First two sides of a lake from above, which look the same, and the question which one has 12 inches.
// Scrolling, or an answer, moves the camera down and shows both cut open. Then the scroll passes the days
// of one winter, from the saved weather of Frame Lake. camera.ts says what each point of the scroll
// shows, and stage.ts draws it.
import { BEATS, depthToScreen, ease, shownAt, SIDES, viewAt, type ReplayDay, type Shown, type Side } from '../ice/camera';
import type { IceStage } from '../ice/stage';
import { THRESHOLDS_CM } from '../../core/ice/params';
import type { DayWeather, IceStory } from '../../core/types';
import { h, prefersStill, setText, setVars } from './dom';
import { addDays, dayLabel, rangeParts } from './format';
import { rowRange } from './lakeRow';
import { ANSWER_WORDS, LAND_WORDS } from './words';

export interface Landing {
  /** <section class="land">: the picture and the words over it. */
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

/** The mean temperature of each day as a bar: cold days hang under the line of 0 °C, warm days stand on it. */
export function tempBars(days: readonly ReplayDay[]): string {
  const t = days.map((d) => d.tMean ?? 0);
  const [top, low] = [Math.max(4, ...t), Math.min(-4, ...t)];
  const bar = (v: number, i: number) => `M${i * 4 + 0.6} ${(top - Math.max(0, v)).toFixed(1)}h2.8v${Math.abs(v).toFixed(1)}h-2.8Z`;
  const cold = t.map((v, i) => (v < 0 ? bar(v, i) : '')).join('');
  const warm = t.map((v, i) => (v > 0 ? bar(v, i) : '')).join('');
  const w = days.length * 4;
  return `<svg viewBox="0 0 ${w} ${(top - low).toFixed(1)}" preserveAspectRatio="none"><path class="cold" d="${cold}"/><path class="warm" d="${warm}"/><path class="zero" d="M0 ${top.toFixed(1)}H${w}"/></svg>`;
}

/** Where the scroll goes when a side is chosen: both sides stand cut open there. */
const SEEN = (BEATS.down[1] + BEATS.clear[0]) / 2;

export function createLanding(onOpen: () => void, thin: Side = Math.random() < 0.5 ? 'left' : 'right'): Landing {
  const canvas = h('canvas', { 'aria-hidden': 'true' });

  // The question, over the ice from above.
  const side = (at: Side) => {
    const b = h('button', { type: 'button', class: `land-side ${at}` }, h('span', null, LAND_WORDS.side[at]));
    b.addEventListener('click', () => choose(at));
    return b;
  };
  const ask = h('div', { class: 'land-ask' }, side('left'), side('right'),
    h('div', { class: 'land-says' }, h('h2', null, LAND_WORDS.ask), h('p', null, LAND_WORDS.askHow)));

  // The answer: both sides cut open.
  const chose = h('p', { class: 'land-chose', role: 'status' });
  const thick = (at: Side) => h('p', { class: `land-thick ${at}` }, LAND_WORDS.inches(at === thin ? SIDES.thin : SIDES.thick));
  const facts = h('div', { class: `land-facts ${thin}` },
    h('p', { class: 'land-deaths' }, h('strong', null, LAND_WORDS.deaths[0]), ' ', LAND_WORDS.deaths[1]), h('p', { class: 'land-source' }, LAND_WORDS.deathsSource));
  const sides = h('div', { class: 'land-sides' },
    h('div', { class: 'land-looked' }, chose, h('h2', null, LAND_WORDS.looked), h('p', null, LAND_WORDS.appearance)), thick('left'), thick('right'), facts);

  // The winter of Frame Lake.
  const when = h('p', { class: 'land-when' });
  const range = h('p', { class: 'land-range' });
  const air = h('p', { class: 'land-air' });
  const bars = h('div', { class: 'land-bars', 'aria-hidden': 'true' }, h('div'), h('div', { class: 'done' }));
  const mark = (cls: string) => h('p', { class: `land-mark ${cls}` });
  const min = mark('min');
  min.append(h('strong', null, LAND_WORDS.min), h('span', null, LAND_WORDS.minSource));
  const low = mark('low');
  const high = mark('high');
  const open = h('button', { type: 'button', class: 'land-open' },
    h('span', { class: 'land-answer' }, LAND_WORDS.drill), h('span', { class: 'land-go' }, LAND_WORDS.openReplay));
  open.addEventListener('click', onOpen);
  const cut = h('div', { class: 'land-cut' },
    h('div', { class: 'land-how' }, h('h2', null, LAND_WORDS.how), h('p', null, LAND_WORDS.howWhy)),
    h('div', { class: 'land-day' }, h('h3', null, LAND_WORDS.replayTitle), when, range, bars, air), low, high, open);

  const stageEl = h('div', { class: 'land-stage' }, canvas, h('div', { class: 'land-split', 'aria-hidden': 'true' }), min, ask, sides, cut);
  const el = h('section', { class: 'land' }, stageEl);

  let stage: IceStage | null = null;
  let days: ReplayDay[] = [];
  let disposed = false;
  let queued = 0;
  let wordsFor = -1;

  function choose(at: Side): void {
    setText(chose, LAND_WORDS.chose(at === thin ? SIDES.thin : SIDES.thick));
    const room = el.offsetHeight - innerHeight;
    scrollTo({ top: el.offsetTop + room * SEEN, behavior: prefersStill() ? 'auto' : 'smooth' });
  }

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
    if (box.bottom < 0 || box.top > innerHeight || !stage) return;
    const raw = room > 0 ? Math.min(1, Math.max(0, -box.top / room)) : 0;
    const p = prefersStill() ? calmScroll(raw) : raw;
    const shown = shownAt(p, days, thin);
    stage.draw({ view: viewAt(p), shown });
    words(shown);
    const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
    const part = (a: number, b: number) => ease((p - a) / (b - a));
    const down = part(BEATS.down[1] - 0.03, BEATS.down[1]);
    const gone = part(BEATS.clear[0] - 0.02, BEATS.clear[0] + 0.02);
    const see = { ask: 1 - part(BEATS.down[0], BEATS.down[0] + 0.05), sides: down * (1 - gone), cut: part(BEATS.clear[0] + 0.03, BEATS.clear[1]) };
    setVars(stageEl, {
      '--ask': see.ask.toFixed(3), '--sides': see.sides.toFixed(3), '--cut': see.cut.toFixed(3), '--min': down.toFixed(3), '--split': (1 - gone).toFixed(3),
      '--y-low': pct(depthToScreen(shown.low)), '--y-high': pct(depthToScreen(shown.high)),
      '--done': pct(1 - (shown.day + 1) / Math.max(1, days.length)), '--drilled': shown.drill > 0.6 ? 1 : 0,
    });
    ask.inert = see.ask < 0.5;
    sides.inert = see.sides < 0.5;
    cut.inert = see.cut < 0.5;
    open.inert = shown.drill <= 0.6;
  }
  const queue = () => { if (!queued) queued = requestAnimationFrame(update); };

  setVars(stageEl, {
    '--y-min': `${(depthToScreen(THRESHOLDS_CM.walk / 2.54) * 100).toFixed(2)}%`, '--y-top': `${(depthToScreen(0) * 100).toFixed(2)}%`,
    '--ask': 1, '--sides': 0, '--cut': 0, '--min': 0, '--split': 1, '--drilled': 0, '--done': '100%',
  });
  sides.inert = cut.inert = true;

  /** Without the drawing, the facts stand on the still picture and the rest is left out. */
  const flat = () => {
    if (disposed) return;
    stage?.dispose();
    stage = null;
    sides.inert = false;
    el.classList.remove('drawn');
    el.classList.add('undrawn');
  };
  void import('../ice/stage').then(({ createIceStage }) => {
    if (disposed) return;
    stage = createIceStage(canvas, flat);
    if (!stage) return flat();
    el.classList.add('drawn');
    // The first frame, before the screen reaches it.
    stage.draw({ view: viewAt(0), shown: shownAt(0, days, thin) });
    update();
  }).catch((e: unknown) => { console.warn(e); flat(); });
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);

  return {
    el,
    setStory(story, weather, savedOn) {
      days = replayDays(story, weather, savedOn);
      wordsFor = -1;
      for (const b of bars.children) b.innerHTML = tempBars(days);
      words(shownAt(1, days, thin));
      wordsFor = -1;
      queue();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(queued);
      removeEventListener('scroll', queue);
      removeEventListener('resize', queue);
      stage?.dispose();
      stage = null;
    },
  };
}
