// The part of the home screen that shows why the thickness matters and how Nilas estimates it.
// The camera rises out of the water of the first screen and looks down at two sides of a lake that look
// the same. Then it goes down and shows both cut open, and falls into the water under the thin side, where
// the number of deaths stands alone. Then the scroll passes the days of one winter, from
// the saved weather of Frame Lake. camera.ts says what each point of the scroll shows, stage.ts draws it,
// and settle.ts finishes a move that the scroll left half way.
import {
  BEATS, depthAt, ease, edgeAt, go, part, faceMatrix, restFor, RESTS, SCREENS, shownAt, SIDES, viewAt, type ReplayDay, type Shown, type Side, type View,
} from '../ice/camera';
import { RANGE_LABEL } from '../ice/depths';
import type { IceStage } from '../ice/stage';
import { THRESHOLDS_CM } from '../../core/ice/params';
import type { DayWeather, IceStory, Lake } from '../../core/types';
import { h, prefersStill, setText, setVars } from './dom';
import { addDays, dayLabel, rangeParts, zoomForArea } from './format';
import { rowRange } from './lakeRow';
import { coverUntil } from './cover';
import type { Hero } from './hero';
import { settleScroll, type Stops } from './settle';
import { ANSWER_WORDS, LAND_WORDS } from './words';

export interface Landing {
  /** <div class="journey">: the first screen, and under it the picture with the words over it. */
  el: HTMLElement;
  /** Gives the replay its winter. */
  setStory(story: IceStory, weather: readonly DayWeather[], savedOn: string, lake: Lake): void;
  /** The view of the first screen as it is now, for the flight to the globe. */
  view(): View;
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
  const sides = h('div', { class: 'land-sides' }, h('h2', null, LAND_WORDS.looked), thick('left'), thick('right'));

  // The deaths, alone: the number falls through the thin ice into the water.
  const fall = h('div', { class: 'land-fall' },
    h('h2', null, h('strong', null, LAND_WORDS.deaths[0]), ' ', h('span', null, LAND_WORDS.deaths[1])), h('p', { class: 'land-source' }, LAND_WORDS.deathsSource));

  // The winter of Frame Lake.
  const when = h('span', { class: 'land-when' });
  const range = h('p', { class: 'land-range' });
  const air = h('p', { class: 'land-air' });
  // Where that lake is: a picture, not a map to use.
  const where = h('div', { class: 'land-map' });
  const bars = h('div', { class: 'land-bars', 'aria-hidden': 'true' }, h('div'), h('div', { class: 'done' }));
  const mark = (cls: string) => h('p', { class: `land-mark ${cls}` });
  const min = mark('min');
  min.append(h('strong', null, LAND_WORDS.min), h('span', null, LAND_WORDS.minSource));
  const low = mark('low');
  const high = mark('high');
  const zone = mark('zone');
  zone.textContent = RANGE_LABEL;
  const cut = h('div', { class: 'land-cut' },
    h('div', { class: 'land-how' }, h('h2', null, LAND_WORDS.what), h('p', null, LAND_WORDS.whatDoes)),
    h('div', { class: 'land-day' }, h('h3', null, LAND_WORDS.replayTitle, ', ', when), range, air, bars), where, zone, low, high);

  const stageEl = h('div', { class: 'land-stage' }, canvas, h('div', { class: 'land-split', 'aria-hidden': 'true' }), ask, sides, fall, min, cut);
  // Where a touch screen stops: one mark for each picture, one for the winter and one for its end.
  const marks = [...RESTS, 1].map((r, i) => {
    const m = h('div', { class: i === RESTS.length - 1 ? 'land-stop winter' : i ? 'land-stop' : 'land-stop first', 'aria-hidden': 'true' });
    setVars(m, { '--at': r });
    return m;
  });
  const land = h('section', { class: 'land' }, ...marks, stageEl);
  // Both screens share one place in the page: the hero lies over the picture until the camera has left it.
  const el = h('div', { class: 'journey' }, hero.el, land);
  setVars(el, { '--screens': SCREENS });

  let stage: IceStage | null = null;
  let days: ReplayDay[] = [];
  let place: Lake | null = null;
  let map: { dispose(): void } | null = null;
  let mapAsked = false;
  let disposed = false;
  let queued = 0;
  let wordsFor = -1;
  const calm = prefersStill();
  /** Where the picture is now; it follows the scroll. */
  let at = -1;
  let before = 0;
  /** Where the eye of the letters is, and how far the first screen has scrolled under them, px. */
  let look: readonly [number, number] = [0, 0];
  let pastNow = 0;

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
    // Under 4 inches it would cover the red line.
    zone.hidden = !p || p.inLo < 4;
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

  /** Draws the picture at p. strip: only what shows over the letters. */
  function picture(p: number, past: number, strip = false): [View, Shown] {
    pastNow = past;
    const shown = shownAt(p, days, thin);
    const view = viewAt(p, hero.edge(past), thin, look);
    stage?.drawNow({ view, shown, ...(strip ? { upTo: edgeAt(view) + 0.02 } : {}) });
    return [view, shown];
  }

  /** past: how far a first screen taller than the window has scrolled, px. */
  function show(p: number, past: number): void {
    const [view, shown] = picture(p, past);
    const [rise, down, falls, clear] = [part(p, BEATS.rise), part(p, BEATS.down), part(p, BEATS.fall), part(p, BEATS.clear)];
    hero.rise(rise, edgeAt(view), rise > 0 && rise < 1 ? faceMatrix(viewAt(0, hero.edge(past), thin, look), view, stageEl.clientWidth, stageEl.clientHeight) : null);
    words(shown);
    showPlace(p);
    const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
    const over = (x: number, a: number, b: number) => ease((x - a) / (b - a));
    const seen = over(down, 0.72, 0.96);
    setVars(stageEl, {
      '--ask': (over(rise, 0.74, 0.97) * (1 - over(down, 0.04, 0.3))).toFixed(3),
      '--split': (over(rise, 0.8, 1) * (1 - over(falls, 0.6, 0.9))).toFixed(3), '--mid': pct(0.5 - (view.aside ?? 0) * 0.55),
      '--ask-room': (1 - over(down, 0, 0.3)).toFixed(3),
      '--sides': (seen * (1 - over(falls, 0.02, 0.3))).toFixed(3),
      '--fell': over(falls, 0.26, 0.96).toFixed(3), '--count': (over(falls, 0.26, 0.46) * (1 - over(clear, 0.3, 0.62))).toFixed(3),
      '--told': (over(falls, 0.6, 0.88) * (1 - over(clear, 0.1, 0.5))).toFixed(3), '--sunk': go(clear / 0.62).toFixed(3),
      '--min': seen.toFixed(3), '--cut': over(clear, 0.46, 0.9).toFixed(3),
      '--y-low': pct(depthAt(view, shown.low)), '--y-high': pct(depthAt(view, shown.high)),
      ...(down >= 1 || p > 0.99 ? depths(view) : {}),
      '--done': pct(1 - (shown.day + 1) / Math.max(1, days.length)),
    });
  }
  const depths = (v: View) => ({ '--y-min': `${(depthAt(v, THRESHOLDS_CM.walk / 2.54) * 100).toFixed(2)}%`, '--y-top': `${(depthAt(v, 0) * 100).toFixed(2)}%` });
  const queue = () => { if (!queued) queued = requestAnimationFrame(update); };

  setVars(stageEl, {
    ...depths(viewAt(1)),
    '--ask': 0, '--ask-room': 1, '--split': 0, '--mid': '50%', '--sides': 0, '--fell': 0, '--count': 0, '--told': 0, '--sunk': 0, '--cut': 0, '--min': 0, '--done': '100%',
  });

  /** The map of the lake loads when the camera is on its way there, so nobody loads it who does not scroll. */
  function showPlace(p: number): void {
    if (mapAsked || !place || p < BEATS.down[0]) return;
    mapAsked = true;
    const lake = place;
    void import('../map/index').then(({ createMap }) => {
      if (disposed) return;
      const m = createMap(where, { center: lake.center, zoom: zoomForArea(lake.areaKm2), still: true });
      m.showLake(lake);
      m.setView(lake.center, zoomForArea(lake.areaKm2));
      map = m;
    }).catch((e: unknown) => { console.warn(e); where.hidden = true; });
  }

  /** Where one scroll can end: every complete picture, both ends of the winter, and the top of each section after it. */
  function stops(): Stops | null {
    if (!stage || !land.offsetHeight) return null;
    const { from, room } = track();
    const end = document.documentElement.scrollHeight - innerHeight;
    const later: number[] = [];
    for (let s = el.nextElementSibling; s; s = s.nextElementSibling) {
      const top = s.getBoundingClientRect().top + scrollY;
      if (s.clientHeight > innerHeight / 3 && top < end) later.push(Math.round(top));
    }
    return { pictures: RESTS.map((r) => Math.round(from + r * room)), winterEnd: Math.round(from + room), later: [...later, end] };
  }
  const from = (y: number, dir: 1 | -1) => {
    if (!stage || !land.offsetHeight) return null;
    const { from: first, room } = track();
    const to = restFor((y - first) / room, dir);
    // A first screen taller than the window scrolls freely until its end shows.
    return to === null || (dir < 0 && y <= first) ? null : first + to * room;
  };
  // Touch screens snap by themselves (landing.css).
  const touch = typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches;
  const settle = calm || touch ? null : settleScroll({ stops, from });
  /** The first rest under the first screen: the question. */
  hero.onDown(() => {
    const { from, room } = track();
    const to = stage ? from + RESTS[1] * room : land.getBoundingClientRect().top + scrollY;
    if (settle) settle.go(to);
    else scrollTo({ top: to, behavior: calm ? 'auto' : 'smooth' });
  });

  /** Without the drawing the two screens stand one under the other, and the facts stand on the still picture. */
  const flat = () => {
    if (disposed) return;
    stage?.dispose();
    stage = null;
    land.classList.remove('drawn');
    land.classList.add('undrawn');
    el.classList.add('apart');
    hero.rise(0, hero.edge(0), null);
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
  // The ice and the shore over the letters move with the eye that sees the letters.
  hero.onEye((eye) => {
    if (!stage || at >= BEATS.rise[1] / 2) return;
    look = eye;
    if (!queued) picture(Math.max(0, at), pastNow, at <= 0);
  });

  return {
    el,
    setStory(story, weather, savedOn, lake) {
      place = lake;
      days = replayDays(story, weather, savedOn);
      for (const b of bars.children) b.innerHTML = tempBars(days);
      wordsFor = -1;
      words(shownAt(1, days, thin));
      wordsFor = -1;
      queue();
    },
    view: () => viewAt(0, hero.edge(0), thin, look),
    dispose() {
      disposed = true;
      cancelAnimationFrame(queued);
      settle?.dispose();
      map?.dispose();
      removeEventListener('scroll', queue);
      removeEventListener('resize', queue);
      stage?.dispose();
      stage = null;
    },
  };
}
