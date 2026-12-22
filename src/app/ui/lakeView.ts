import { THRESHOLDS_CM } from '../../core/ice/params';
import type { IceDay, IceStory, Lake, LatLon } from '../../core/types';
import { growthSeconds, thresholdLabel } from '../scene/layout';
import { h, prefersStill, setText, setVars } from './dom';
import { classifyError, loadLakeStory, nightWindow, type Failure, type NightWindow, type StoryDeps } from './flow';
import { dayAriaText, dayKind, dayLabel, dayText, freezeText, iceAmountText, rangeText, verdictText, zoomForArea } from './format';
import { shareLink, type Route } from './link';
import { SAMPLE_LAKE, SAMPLE_STORY, SAMPLE_TODAY } from './sample';
import { VERDICT_SHORT, WORDS } from './words';

interface SceneHandle { setStory(s: IceStory): void; setDay(i: number, opts?: { immediate?: boolean }): void; resize(): void; dispose(): void }
interface MapHandle {
  setView(c: LatLon, z: number): void;
  onPick(cb: (p: LatLon) => void): void;
  showLake(l: Lake | null): void;
  dispose(): void;
}

export type LakeStart =
  /**
   * exact: the point is known to be water. If not and no lake is found, ask for a tap instead of erroring.
   * osmId: the OSM id of a lake picked from search results, with that result's centre as `at`.
   */
  | { kind: 'load'; at: LatLon; exact: boolean; osmId?: string }
  | { kind: 'sample' };

export interface LakeViewOpts {
  start: LakeStart;
  deps: StoryDeps;
  today(): string;
  onBack(): void;
  /**
   * Called when the shown place changes, so the address bar can follow.
   * osmId is the search result's OSM id the shown lake was loaded with, if any.
   */
  onRoute(r: Route, osmId?: string): void;
}

const PICK_ZOOM = 12;
/** Horizontal drag on the ice: pixels per night. */
const PX_PER_NIGHT = 8;
/** Page Up / Page Down on the scrubber: nights per step. */
const WEEK = 7;
/** Extra time after the verdict's reveal before the fallback timer shows it anyway, in ms. */
const REVEAL_SLACK_MS = 600;
/** How long the copy confirmation stays, in ms. */
const COPIED_MS = 4000;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const pct = (x: number) => `${(x * 100).toFixed(3)}%`;

/** Renders the lake screen into root and returns its cleanup. */
export function renderLakeView(root: HTMLElement, opts: LakeViewOpts): () => void {
  let disposed = false;
  let ctl: AbortController | null = null;
  let scene: SceneHandle | null = null;
  let map: MapHandle | null = null;
  let shown: { lake: Lake; story: IceStory; today: string; route: Route; win: NightWindow } | null = null;
  let lastAt: LatLon | null = null;

  // Header
  const back = h('button', { type: 'button', class: 'back' }, WORDS.back);
  const share = h('button', { type: 'button', class: 'share', hidden: '' }, WORDS.share);
  // The copy confirmation is a sentence, so it goes on its own line under the buttons, not into a button.
  const copied = h('p', { class: 'copied', role: 'status' });
  // One line above the readout for an estimate that does not come from today's live weather:
  // the sample's made-up weather, or a demo lake's saved weather when the weather service failed.
  const badge = h('p', { class: 'badge', hidden: '' });

  // Readout: lake name, the verdict for today in full sentences, then the range for the shown night.
  // The short sentence shows only on phones, where base.css moves the range and it above the ice
  // and the full verdict, the night line and the freeze-up line below the night strip.
  const title = h('h1', { class: 'title' });
  const verdict = h('p', { class: 'verdict' });
  const inches = h('strong', { class: 'in' });
  const cm = h('span', { class: 'cm' });
  const range = h('p', { class: 'range' }, inches, ' ', cm);
  const short = h('p', { class: 'short' });
  const when = h('p', { class: 'when' });
  const freeze = h('p', { class: 'freeze' });
  const readout = h('section', { class: 'readout', hidden: '' }, title, verdict, range, short, when, freeze);
  /** Both carry today's verdict and land together when the ice has grown. */
  const statements = [verdict, short];

  // Stage: the 3D cut, a flat fallback without WebGL, and the status line on top.
  const canvas = h('canvas', { class: 'scene', 'aria-hidden': 'true' });
  const flat = buildFlat();
  const statusMsg = h('p', { class: 'msg' });
  const statusActs = h('div', { class: 'acts' });
  const status = h('div', { class: 'status', 'aria-live': 'polite', hidden: '' }, statusMsg, statusActs);
  const stage = h('div', { class: 'stage' }, canvas, flat.el, status);
  // What the orange lines in the cut mean.
  const linesNote = h('p', { class: 'lines-note', hidden: '' }, WORDS.linesNote);

  // Night strip: one bar per night under a real range input.
  const nights = h('div', { class: 'nights', 'aria-hidden': 'true' });
  const marks = h('div', { class: 'marks', 'aria-hidden': 'true' });
  const scrub = h('input', { type: 'range', min: '0', max: '0', step: '1', value: '0', 'aria-label': WORDS.night });
  const strip = h('div', { class: 'strip', hidden: '' }, nights, scrub, marks);

  const mapEl = h('div', { class: 'map' });

  // On phones this one-line notice replaces the app's estimate footer (mobile.css hides that one);
  // a tap opens the full notice. Wide screens keep the footer and never show this.
  const notice = h('details', { class: 'notice' },
    h('summary', null, WORDS.estimateShort),
    h('p', null, WORDS.estimate),
  );

  root.append(
    h('main', { class: 'lake' },
      h('header', { class: 'bar' }, back, share, copied),
      badge,
      readout,
      stage,
      linesNote,
      strip,
      mapEl,
    ),
    notice,
  );

  back.addEventListener('click', () => opts.onBack());

  let copiedTimer: ReturnType<typeof setTimeout> | null = null;

  share.addEventListener('click', async () => {
    if (!shown) return;
    const url = shareLink(location.href, shown.route);
    try {
      await navigator.clipboard.writeText(url);
      setText(copied, WORDS.copied);
      if (copiedTimer !== null) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        copiedTimer = null;
        setText(copied, '');
      }, COPIED_MS);
    } catch {
      window.prompt(WORDS.sharePrompt, url);
    }
  });

  scrub.addEventListener('input', () => showDay(Number(scrub.value)));
  scrub.addEventListener('keydown', (e) => {
    const step = e.key === 'PageUp' ? WEEK : e.key === 'PageDown' ? -WEEK : 0;
    if (!step || !shown) return;
    e.preventDefault();
    moveTo(Number(scrub.value) + step);
  });

  // Drag sideways on the ice to move through the nights. Vertical drags still scroll the page.
  let drag: { id: number; x: number; from: number } | null = null;
  stage.addEventListener('pointerdown', (e) => {
    if (!shown || scrub.disabled || !e.isPrimary || e.button !== 0) return;
    if ((e.target as Element | null)?.closest('.status')) return;
    drag = { id: e.pointerId, x: e.clientX, from: Number(scrub.value) };
    stage.setPointerCapture(e.pointerId);
    stage.classList.add('dragging');
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    moveTo(drag.from + Math.round((e.clientX - drag.x) / PX_PER_NIGHT));
  });
  const endDrag = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    stage.classList.remove('dragging');
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);

  function moveTo(i: number): void {
    if (!shown) return;
    const v = clamp(i, shown.win.first, shown.win.last);
    if (String(v) === scrub.value) return;
    scrub.value = String(v);
    showDay(v);
  }

  function setStatus(msg: string, acts: HTMLButtonElement[] = [], busy = false): void {
    setText(statusMsg, msg);
    statusActs.replaceChildren(...acts);
    status.hidden = !msg && acts.length === 0;
    status.classList.toggle('busy', busy);
  }

  function button(label: string, fn: () => void): HTMLButtonElement {
    const b = h('button', { type: 'button' }, label);
    b.addEventListener('click', fn);
    return b;
  }

  function showDay(i: number): void {
    if (!shown) return;
    const { story, today, win } = shown;
    const day = story.days[i];
    readout.classList.toggle('away', i !== win.today);
    for (const el of nights.querySelectorAll('.on')) el.classList.remove('on');
    nights.children[i - win.first]?.classList.add('on');
    if (!day) {
      setText(inches, WORDS.noIce);
      setText(cm, '');
      setText(when, '');
      flat.show(undefined);
      return;
    }
    const r = day.frozen ? rangeText(day.ice) : null;
    setText(inches, r ? r.inches : WORDS.noIce);
    setText(cm, r ? r.cm : '');
    setText(when, dayText(day, today));
    when.classList.toggle('fc', dayKind(day, today) === 'forecast');
    scrub.setAttribute('aria-valuetext', dayAriaText(day, today));
    scene?.setDay(i, { immediate: drag !== null });
    flat.show(day);
  }

  /**
   * today: the day the estimate is for. note: the line for the badge, if any.
   * osmId: the search result's OSM id the lake was loaded with, passed on to onRoute.
   */
  function show(lake: Lake, story: IceStory, today: string, route: Route, note: string | null = null, osmId?: string): void {
    const win = nightWindow(story) ?? { first: 0, today: 0, last: 0 };
    shown = { lake, story, today, route, win };
    setText(title, lake.name ?? WORDS.unnamed);
    // The verdict is about today, so it takes today's band, the band it came from.
    const band = story.today?.ice ?? null;
    setText(verdict, verdictText(story.verdict, band));
    // Without today's numbers the full verdict tells the reader to stay off; the short one says the same.
    const noData = story.verdict !== 'open-water' && !(band && iceAmountText(band));
    setText(short, VERDICT_SHORT[noData ? 'not-yet' : story.verdict]);
    for (const el of statements) el.dataset.verdict = story.verdict;
    setText(freeze, freezeText(story, today));
    const badgeText = route.kind === 'sample' ? WORDS.sampleBadge : note;
    setText(badge, badgeText ?? '');
    badge.hidden = !badgeText;
    share.hidden = false;
    readout.hidden = false;
    strip.hidden = false;
    linesNote.hidden = false;

    scrub.min = String(win.first);
    scrub.max = String(win.last);
    scrub.value = String(win.today);
    scrub.disabled = win.last <= win.first;
    buildStrip(story, win);
    flat.setStory(story, win);

    // The verdict lands when the scene's ice has finished growing to today. Without a scene yet,
    // it waits for the scene to load (or fail) and starts the growth.
    holdVerdict();
    scene?.setStory(story);
    if (scene || canvas.hidden) revealVerdict();
    showDay(win.today);
    map?.showLake(lake);
    map?.setView(lake.center, zoomForArea(lake.areaKm2));
    setStatus('');
    opts.onRoute(route, osmId);
  }

  let revealTimer: ReturnType<typeof setTimeout> | null = null;

  /** Hides the verdict until revealVerdict runs. */
  function holdVerdict(): void {
    if (revealTimer !== null) clearTimeout(revealTimer);
    revealTimer = null;
    for (const el of statements) {
      el.classList.remove('land');
      el.classList.add('hold');
    }
  }

  /** Lands the verdict when the growth replay to today ends. */
  function revealVerdict(): void {
    if (!shown || !verdict.classList.contains('hold')) return;
    const settle = scene && !canvas.hidden && !prefersStill() ? growthSeconds(shown.story, shown.win.today) : 0;
    for (const el of statements) {
      setVars(el, { '--settle': `${settle.toFixed(2)}s` });
      el.classList.remove('hold');
    }
    void verdict.offsetWidth;
    for (const el of statements) el.classList.add('land');
    // A page in the background may not run the animation; the sentences must not stay hidden.
    revealTimer = setTimeout(() => {
      revealTimer = null;
      for (const el of statements) el.classList.remove('land');
    }, settle * 1000 + REVEAL_SLACK_MS);
  }

  function buildStrip(story: IceStory, win: NightWindow): void {
    const span = win.last - win.first;
    const slice = story.days.slice(win.first, win.last + 1);
    const top = Math.max(THRESHOLDS_CM.walk * 1.5, ...slice.map((d) => (d.frozen ? d.ice.high : 0)));
    const x = (i: number) => (span > 0 ? (i - win.first) / span : 0.5);
    setVars(strip, { '--bar': pct(Math.min(0.7 / (span + 1), 0.04)), '--walk': pct(THRESHOLDS_CM.walk / top) });

    const bars = slice.map((d, k) => {
      const i = win.first + k;
      const cls = ['n', d.forecast ? 'fc' : '', i === win.today ? 'now' : ''].filter(Boolean).join(' ');
      const bar = h('span', { class: cls });
      const hi = d.frozen ? clamp(d.ice.high / top, 0, 1) : 0;
      const lo = d.frozen ? clamp(d.ice.low / top, 0, 1) : 0;
      setVars(bar, { '--x': pct(x(i)), '--hi': pct(hi), '--lo': pct(hi > 0 ? lo / hi : 0) });
      return bar;
    });
    const zone = win.last > win.today ? h('span', { class: 'fc-zone' }) : null;
    if (zone) setVars(zone, { '--from': pct(x(win.today + 0.5)) });
    nights.replaceChildren(...bars, h('span', { class: 'walk' }), ...(zone ? [zone] : []));

    const todayMark = h('span', { class: 'm-today' }, WORDS.today);
    setVars(todayMark, { '--x': pct(x(win.today)) });
    const kids: HTMLElement[] = [todayMark];
    if (x(win.today) > 0.3) kids.push(h('span', { class: 'm-first' }, dayLabel(story.days[win.first].date)));
    if (zone) {
      const fc = h('span', { class: 'm-fc' }, WORDS.forecast);
      setVars(fc, { '--from': pct(x(win.today + 0.5)) });
      kids.push(fc);
    }
    marks.replaceChildren(...kids);
  }

  function clearShown(): void {
    shown = null;
    setText(title, '');
    readout.hidden = true;
    strip.hidden = true;
    linesNote.hidden = true;
    share.hidden = true;
    badge.hidden = true;
    setText(badge, '');
    map?.showLake(null);
  }

  function showSample(): void {
    ctl?.abort();
    show(SAMPLE_LAKE, SAMPLE_STORY, SAMPLE_TODAY, { kind: 'sample' });
  }

  async function load(at: LatLon, exact: boolean, osmId?: string): Promise<void> {
    ctl?.abort();
    const mine = (ctl = new AbortController());
    lastAt = at;
    clearShown();
    setStatus(WORDS.steps.lake, [], true);
    try {
      const result = await loadLakeStory(at, opts.today(), opts.deps, {
        signal: mine.signal,
        onStep: (s) => setStatus(WORDS.steps[s], [], true),
        osmId,
      });
      if (mine.signal.aborted || disposed) return;
      // A point that was not picked on the water may be where the user stands: link the lake's center instead.
      // With saved weather, result.today is the day the copy was saved, so that day reads as the estimate's day.
      const route: Route = { kind: 'lake', at: exact ? at : result.lake.center };
      show(result.lake, result.story, result.today, route, result.saved?.note ?? null, osmId);
    } catch (e) {
      if (mine.signal.aborted || disposed) return;
      const why = classifyError(e);
      if (why === 'aborted') return;
      if (why !== 'no-lake') console.warn(e);
      fail(why, at, exact, osmId);
    }
  }

  function fail(why: Failure, at: LatLon, exact: boolean, osmId?: string): void {
    if (why === 'no-lake') {
      map?.setView(at, PICK_ZOOM);
      return setStatus(exact ? WORDS.noLake : WORDS.tapLake);
    }
    const msg = why === 'offline' ? WORDS.offline : why === 'busy' ? WORDS.busy : WORDS.failed;
    setStatus(msg, [button(WORDS.retry, () => void load(at, exact, osmId)), button(WORDS.showSample, showSample)]);
  }

  // Map and scene load in parallel with the data; either may fail without breaking the readout.
  const startCenter = opts.start.kind === 'sample' ? SAMPLE_LAKE.center : opts.start.at;
  const startZoom = opts.start.kind === 'sample' ? zoomForArea(SAMPLE_LAKE.areaKm2) : PICK_ZOOM;

  import('../map/index')
    .then(({ createMap }) => {
      if (disposed) return;
      map = createMap(mapEl, { center: startCenter, zoom: startZoom });
      map.onPick((p) => void load(p, true));
      if (shown) {
        map.showLake(shown.lake);
        map.setView(shown.lake.center, zoomForArea(shown.lake.areaKm2));
      } else if (lastAt) {
        map.setView(lastAt, PICK_ZOOM);
      }
    })
    .catch((e) => {
      console.warn(e);
      mapEl.hidden = true;
    });

  let ro: ResizeObserver | null = null;
  import('../scene/index')
    .then(({ createIceScene }) => {
      if (disposed) return;
      scene = createIceScene(canvas);
      if (shown) {
        scene.setStory(shown.story);
        scene.setDay(Number(scrub.value));
        revealVerdict();
      }
      ro = new ResizeObserver(() => scene?.resize());
      ro.observe(stage);
    })
    .catch((e) => {
      // No WebGL: draw the same layers flat.
      console.warn(e);
      canvas.hidden = true;
      flat.el.hidden = false;
      revealVerdict();
    });

  if (opts.start.kind === 'sample') showSample();
  else void load(opts.start.at, opts.start.exact, opts.start.osmId);

  return () => {
    disposed = true;
    ctl?.abort();
    if (revealTimer !== null) clearTimeout(revealTimer);
    if (copiedTimer !== null) clearTimeout(copiedTimer);
    ro?.disconnect();
    scene?.dispose();
    map?.dispose();
    scene = null;
    map = null;
  };
}

/** A flat cut through the ice, for browsers without WebGL. Same layers, same reference line. */
function buildFlat(): { el: HTMLDivElement; setStory(s: IceStory, w: NightWindow): void; show(d: IceDay | undefined): void } {
  const snow = h('span', { class: 'f-snow' });
  const white = h('span', { class: 'f-white' });
  const clear = h('span', { class: 'f-clear' });
  const haze = h('span', { class: 'f-haze' });
  const walk = h('span', { class: 'f-walk' }, h('span', null, thresholdLabel(THRESHOLDS_CM.walk)));
  const el = h('div', { class: 'flat', hidden: '', 'aria-hidden': 'true' }, snow, haze, clear, white, h('span', { class: 'f-surface' }), walk);
  let depth = THRESHOLDS_CM.walk * 2.5; // cm shown below the surface

  return {
    el,
    setStory(s, w) {
      const hi = Math.max(0, ...s.days.slice(w.first, w.last + 1).map((d) => (d.frozen ? d.ice.high : 0)));
      depth = Math.max(THRESHOLDS_CM.walk * 2.5, hi * 1.2);
      setVars(el, { '--walk': pct(THRESHOLDS_CM.walk / depth) });
    },
    show(d) {
      const frozen = !!d?.frozen;
      const mid = frozen ? Math.max(0, d!.ice.mid) : 0;
      const w = frozen ? clamp(d!.whiteIceCm, 0, mid) : 0;
      const f = (c: number) => pct(clamp(c / depth, 0, 1));
      setVars(el, {
        '--snow': f(d ? d.snowOnTopCm : 0),
        '--white': f(w),
        '--clear': f(mid - w),
        '--lo': f(frozen ? d!.ice.low : 0),
        '--hi': f(frozen ? d!.ice.high : 0),
      });
      el.classList.toggle('fc', !!d?.forecast);
    },
  };
}
