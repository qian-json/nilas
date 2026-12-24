// The part of the home screen that shows why the thickness matters and how Nilas estimates it.
// The camera rises out of the water of the first screen and looks down at two sides of a lake that look
// the same. Then it goes down and shows both cut open. Then the scroll passes the days of one winter, from
// the saved weather of Frame Lake. camera.ts says what each point of the scroll shows, stage.ts draws it,
// and settle.ts finishes a move that the scroll left half way.
import {
  BEATS, depthToScreen, ease, edgeAt, nextRest, part, restFor, RESTS, SCREENS, shownAt, SIDES, viewAt, type ReplayDay, type Shown, type Side,
} from '../ice/camera';
import type { IceStage } from '../ice/stage';
import { THRESHOLDS_CM } from '../../core/ice/params';
import type { DayWeather, IceStory } from '../../core/types';
import { h, prefersStill, setText, setVars } from './dom';
import { addDays, dayLabel, rangeParts } from './format';
import { rowRange } from './lakeRow';
import { coverUntil } from './cover';
import type { Hero } from './hero';
import { settleScroll } from './settle';
import { ANSWER_WORDS, LAND_WORDS } from './words';

export interface Landing {
  /** <div class="journey">: the first screen, and under it the picture with the words over it. */
  el: HTMLElement;
  /** Gives the replay its winter. */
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

/** "-6 °F (-21 °C)" with a minus sign. */
export function airText(c: number): string {
  const n = (x: number) => String(Math.round(x) || 0).replace('-', '\u2212');
  return LAND_WORDS.air(n(c * 1.8 + 32), n(c));
}

/** With less motion asked for, the camera does not travel: the page shows each complete picture in turn. */
export function calmScroll(p: number): number {
  for (let i = 1; i < RESTS.length; i++) if (p < RESTS[i]!) return p < (RESTS[i - 1]! + RESTS[i]!) / 2 ? RESTS[i - 1]! : RESTS[i]!;
  return p;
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

/** ms in which the picture catches up with the scroll. It takes the steps out of a mouse wheel. */
const FOLLOW_MS = 45;

/** hero: the first screen. The rise of the camera carries its letters down and off the screen. */
export function createLanding(hero: Hero, thin: Side = Math.random() < 0.5 ? 'left' : 'right'): Landing {
  const canvas = h('canvas', { 'aria-hidden': 'true' });

  // The question, over the ice from above.
  const ask = h('div', { class: 'land-ask' }, h('h2', null, LAND_WORDS.ask), h('p', null, LAND_WORDS.askSides));

  // The answer: both sides cut open.
  const thick = (at: Side) => h('p', { class: `land-thick ${at}` }, LAND_WORDS.inches(at === thin ? SIDES.thin : SIDES.thick));
  const facts = h('div', { class: `land-facts ${thin}` },
    h('p', { class: 'land-deaths' }, h('strong', null, LAND_WORDS.deaths[0]), ' ', LAND_WORDS.deaths[1]), h('p', { class: 'land-source' }, LAND_WORDS.deathsSource));
  const sides = h('div', { class: 'land-sides' }, h('h2', null, LAND_WORDS.looked), thick('left'), thick('right'), facts);

  // The winter of Frame Lake.
  const when = h('span', { class: 'land-when' });
  const range = h('p', { class: 'land-range' });
  const air = h('p', { class: 'land-air' });
  const bars = h('div', { class: 'land-bars', 'aria-hidden': 'true' }, h('div'), h('div', { class: 'done' }));
  const mark = (cls: string) => h('p', { class: `land-mark ${cls}` });
  const min = mark('min');
  min.append(h('strong', null, LAND_WORDS.min), h('span', null, LAND_WORDS.minSource));
  const low = mark('low');
  const high = mark('high');
  const cut = h('div', { class: 'land-cut' },
    h('div', { class: 'land-how' }, h('h2', null, LAND_WORDS.how), h('p', null, LAND_WORDS.howWhy)),
    h('div', { class: 'land-day' }, h('h3', null, LAND_WORDS.replayTitle, ', ', when), range, air, bars), low, high);

  const stageEl = h('div', { class: 'land-stage' }, canvas, h('div', { class: 'land-split', 'aria-hidden': 'true' }), min, ask, sides, cut);
  const land = h('section', { class: 'land' }, stageEl);
  // Both screens share one place in the page: the hero lies over the picture until the camera has left it.
  const el = h('div', { class: 'journey' }, hero.el, land);
  setVars(el, { '--screens': SCREENS });

  let stage: IceStage | null = null;
  let days: ReplayDay[] = [];
  let disposed = false;
  let queued = 0;
  let wordsFor = -1;
  const calm = prefersStill();
  /** Where the picture is now; it follows the scroll. */
  let at = -1;
  let before = 0;

  function words(s: Shown): void {
    const d = days[s.day];
    if (!d || s.day === wordsFor) return;
    wordsFor = s.day;
    const p = rangeParts(d.ice);
    setText(when, dayLabel(d.date));
    setText(range, p ? ANSWER_WORDS.inches(p.inLo, p.inHi) : rowRange({ verdict: 'open-water', low: null, high: null }));
    setText(air, d.tMean === null ? '' : airText(d.tMean));
    setText(low, p ? LAND_WORDS.depth(p.inLo) : '');
    setText(high, p ? LAND_WORDS.depth(p.inHi) : '');
    low.hidden = !p?.inLo;
    high.hidden = !p;
  }

  /** The first px of the scroll that moves the camera, and how many px move it. A tall first screen scrolls to its end before that. */
  function track(): { from: number; room: number } {
    const extra = hero.extra();
    return { from: land.getBoundingClientRect().top + scrollY + extra, room: Math.max(1, land.offsetHeight - stageEl.offsetHeight - extra) };
  }

  function update(now: number): void {
    queued = 0;
    if (!stage || !land.offsetHeight) return;
    const { from, room } = track();
    const y = (scrollY - from) / room;
    const raw = Math.min(1, Math.max(0, y));
    const goal = calm ? calmScroll(raw) : raw;
    const dt = Math.min(100, now - before);
    before = now;
    // Near enough, far off (a jump), or off the screen: there at once.
    if (calm || at < 0 || Math.abs(goal - at) < 2e-4 || Math.abs(goal - at) > 0.5 || y > 1.3) at = goal;
    else {
      at += (goal - at) * (1 - Math.exp(-dt / FOLLOW_MS));
      queue();
    }
    if (y <= 1.3) show(at, Math.min(hero.extra(), Math.max(0, scrollY - from + hero.extra())));
  }

  /** past: how far a first screen taller than the window has scrolled, px. */
  function show(p: number, past: number): void {
    const shown = shownAt(p, days, thin);
    const view = viewAt(p, hero.edge(past));
    const [rise, down, clear] = [part(p, BEATS.rise), part(p, BEATS.down), part(p, BEATS.clear)];
    stage?.drawNow({ view, shown });
    hero.rise(rise, edgeAt(view), Math.cos(view.pitch));
    words(shown);
    const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
    const over = (x: number, a: number, b: number) => ease((x - a) / (b - a));
    const seen = over(down, 0.72, 0.96);
    setVars(stageEl, {
      '--ask': (over(rise, 0.74, 0.97) * (1 - over(down, 0.04, 0.3))).toFixed(3),
      '--split': (over(rise, 0.8, 1) * (1 - over(clear, 0.2, 0.6))).toFixed(3),
      '--ask-room': (1 - over(down, 0, 0.3)).toFixed(3),
      '--sides': (seen * (1 - over(clear, 0.04, 0.4))).toFixed(3),
      '--min': seen.toFixed(3), '--cut': over(clear, 0.55, 0.95).toFixed(3),
      '--y-low': pct(depthToScreen(shown.low)), '--y-high': pct(depthToScreen(shown.high)),
      '--done': pct(1 - (shown.day + 1) / Math.max(1, days.length)),
    });
  }
  const queue = () => { if (!queued) queued = requestAnimationFrame(update); };

  setVars(stageEl, {
    '--y-min': `${(depthToScreen(THRESHOLDS_CM.walk / 2.54) * 100).toFixed(2)}%`, '--y-top': `${(depthToScreen(0) * 100).toFixed(2)}%`,
    '--ask': 0, '--ask-room': 1, '--split': 0, '--sides': 0, '--cut': 0, '--min': 0, '--done': '100%',
  });

  const rest = (find: (p: number, dir: 1 | -1) => number | null) => (y: number, dir: 1 | -1) => {
    if (!stage || !land.offsetHeight) return null;
    const { from, room } = track();
    const to = find((y - from) / room, dir);
    // A first screen taller than the window scrolls freely until its end shows.
    if (to === null || (dir < 0 && y <= from)) return null;
    return from + to * room;
  };
  const settle = calm ? null : settleScroll({ next: rest(nextRest), from: rest(restFor) });
  /** The first rest under the first screen: the question. */
  hero.onDown(() => {
    const { from, room } = track();
    const to = stage ? from + RESTS[1] * room : land.getBoundingClientRect().top + scrollY;
    if (settle) settle.go(to);
    else scrollTo({ top: to, behavior: 'auto' });
  });

  /** Without the drawing the two screens stand one under the other, and the facts stand on the still picture. */
  const flat = () => {
    if (disposed) return;
    stage?.dispose();
    stage = null;
    land.classList.remove('drawn');
    land.classList.add('undrawn');
    el.classList.add('apart');
    hero.rise(0, hero.edge(0), 1);
  };
  coverUntil(import('../ice/stage').then(({ createIceStage }) => {
    if (disposed) return;
    stage = createIceStage(canvas, flat);
    if (!stage) return flat();
    land.classList.add('drawn');
    show(0, 0);
    queue();
  }).catch((e: unknown) => { console.warn(e); flat(); }));
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  hero.onPlaced(queue);

  return {
    el,
    setStory(story, weather, savedOn) {
      days = replayDays(story, weather, savedOn);
      for (const b of bars.children) b.innerHTML = tempBars(days);
      wordsFor = -1;
      words(shownAt(1, days, thin));
      wordsFor = -1;
      queue();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(queued);
      settle?.dispose();
      removeEventListener('scroll', queue);
      removeEventListener('resize', queue);
      stage?.dispose();
      stage = null;
    },
  };
}
