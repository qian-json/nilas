import type { IceStory, Lake, LatLon } from '../../core/types';
import { h, setText } from './dom';
import { classifyError, loadLakeStory, type Failure, type StoryDeps } from './flow';
import { dayLabel, defaultDayIndex, freezeText, rangeText, zoomForArea } from './format';
import { shareLink, type Route } from './link';
import { SAMPLE_LAKE, SAMPLE_STORY, SAMPLE_TODAY } from './sample';
import { VERDICT_WORDS, WORDS } from './words';

interface SceneHandle { setStory(s: IceStory): void; setDay(i: number): void; resize(): void; dispose(): void }
interface MapHandle {
  setView(c: LatLon, z: number): void;
  onPick(cb: (p: LatLon) => void): void;
  showLake(l: Lake | null): void;
  dispose(): void;
}

export type LakeStart =
  /** exact: the point is known to be water. If not and no lake is found, ask for a tap instead of erroring. */
  | { kind: 'load'; at: LatLon; exact: boolean }
  | { kind: 'sample' };

export interface LakeViewOpts {
  start: LakeStart;
  deps: StoryDeps;
  today(): string;
  onBack(): void;
  /** Called when the shown place changes, so the address bar can follow. */
  onRoute(r: Route): void;
}

const PICK_ZOOM = 12;

/** Renders the lake screen into root and returns its cleanup. */
export function renderLakeView(root: HTMLElement, opts: LakeViewOpts): () => void {
  let disposed = false;
  let ctl: AbortController | null = null;
  let scene: SceneHandle | null = null;
  let map: MapHandle | null = null;
  let shown: { lake: Lake; story: IceStory; today: string; route: Route } | null = null;
  let lastAt: LatLon | null = null;

  // Header
  const back = h('button', { type: 'button', class: 'back' }, `← ${WORDS.back}`);
  const title = h('h1', { class: 'title' });
  const share = h('button', { type: 'button', class: 'share', hidden: '' }, WORDS.share);
  const badge = h('p', { class: 'badge', hidden: '' }, WORDS.sampleBadge);

  // 3D stage and status on top of it
  const canvas = h('canvas', { class: 'scene', 'aria-hidden': 'true' });
  const statusMsg = h('p', { class: 'msg' });
  const statusActs = h('div', { class: 'acts' });
  const status = h('div', { class: 'status', 'aria-live': 'polite' }, statusMsg, statusActs);
  const stage = h('div', { class: 'stage' }, canvas, status);

  // Readout
  const verdict = h('p', { class: 'verdict' });
  const inches = h('strong', { class: 'in' });
  const cm = h('span', { class: 'cm' });
  const range = h('p', { class: 'range' }, inches, ' ', cm);
  const when = h('p', { class: 'when' });
  const freeze = h('p', { class: 'freeze' });
  const scrub = h('input', { type: 'range', min: '0', max: '0', step: '1', value: '0', 'aria-label': WORDS.night });
  const readout = h('section', { class: 'readout', hidden: '' }, verdict, range, when, scrub, freeze);

  const mapEl = h('div', { class: 'map' });

  root.append(
    h('main', { class: 'lake' },
      h('header', { class: 'bar' }, back, title, share),
      badge,
      stage,
      readout,
      mapEl,
    ),
  );

  back.addEventListener('click', () => opts.onBack());

  share.addEventListener('click', async () => {
    if (!shown) return;
    const url = shareLink(location.href, shown.route);
    try {
      await navigator.clipboard.writeText(url);
      setText(share, WORDS.copied);
      setTimeout(() => setText(share, WORDS.share), 2000);
    } catch {
      window.prompt(WORDS.share, url);
    }
  });

  scrub.addEventListener('input', () => showDay(Number(scrub.value)));

  function setStatus(msg: string, acts: HTMLButtonElement[] = []): void {
    setText(statusMsg, msg);
    statusActs.replaceChildren(...acts);
    status.hidden = !msg && acts.length === 0;
  }

  function button(label: string, fn: () => void): HTMLButtonElement {
    const b = h('button', { type: 'button' }, label);
    b.addEventListener('click', fn);
    return b;
  }

  function showDay(i: number): void {
    if (!shown) return;
    const { story, today } = shown;
    const day = story.days[i];
    if (!day) {
      setText(inches, WORDS.noIce);
      setText(cm, '');
      setText(when, '');
      return;
    }
    const r = day.frozen ? rangeText(day.ice) : null;
    setText(inches, r ? r.inches : WORDS.noIce);
    setText(cm, r ? r.cm : '');
    const tag = day.date === today ? ` · ${WORDS.today}` : day.forecast ? ` · ${WORDS.forecast}` : '';
    setText(when, dayLabel(day.date) + tag);
    scrub.setAttribute('aria-valuetext', `${dayLabel(day.date)}${tag}: ${r ? `${r.inches}, ${r.cm}` : WORDS.noIce}`);
    scene?.setDay(i);
  }

  function show(lake: Lake, story: IceStory, today: string, route: Route): void {
    shown = { lake, story, today, route };
    setText(title, lake.name ?? WORDS.unnamed);
    setText(verdict, VERDICT_WORDS[story.verdict]);
    verdict.dataset.verdict = story.verdict;
    setText(freeze, freezeText(story, today));
    badge.hidden = route.kind !== 'sample';
    share.hidden = false;
    readout.hidden = false;
    const i = Math.max(0, defaultDayIndex(story));
    scrub.max = String(Math.max(0, story.days.length - 1));
    scrub.value = String(i);
    scrub.disabled = story.days.length < 2;
    scene?.setStory(story);
    showDay(i);
    map?.showLake(lake);
    map?.setView(lake.center, zoomForArea(lake.areaKm2));
    setStatus('');
    opts.onRoute(route);
  }

  function clearShown(): void {
    shown = null;
    setText(title, '');
    readout.hidden = true;
    share.hidden = true;
    badge.hidden = true;
    map?.showLake(null);
  }

  function showSample(): void {
    ctl?.abort();
    show(SAMPLE_LAKE, SAMPLE_STORY, SAMPLE_TODAY, { kind: 'sample' });
  }

  async function load(at: LatLon, exact: boolean): Promise<void> {
    ctl?.abort();
    const mine = (ctl = new AbortController());
    lastAt = at;
    clearShown();
    setStatus(WORDS.steps.lake);
    const today = opts.today();
    try {
      const { lake, story } = await loadLakeStory(at, today, opts.deps, {
        signal: mine.signal,
        onStep: (s) => setStatus(WORDS.steps[s]),
      });
      if (mine.signal.aborted || disposed) return;
      // A point that was not picked on the water may be where the user stands: link the lake's center instead.
      show(lake, story, today, { kind: 'lake', at: exact ? at : lake.center });
    } catch (e) {
      if (mine.signal.aborted || disposed) return;
      const why = classifyError(e);
      if (why === 'aborted') return;
      if (why !== 'no-lake') console.warn(e);
      fail(why, at, exact);
    }
  }

  function fail(why: Failure, at: LatLon, exact: boolean): void {
    if (why === 'no-lake') {
      map?.setView(at, PICK_ZOOM);
      return setStatus(exact ? WORDS.noLake : WORDS.tapLake);
    }
    const msg = why === 'offline' ? WORDS.offline : why === 'busy' ? WORDS.busy : WORDS.failed;
    setStatus(msg, [button(WORDS.retry, () => void load(at, exact)), button(WORDS.showSample, showSample)]);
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
      }
      ro = new ResizeObserver(() => scene?.resize());
      ro.observe(stage);
    })
    .catch((e) => {
      console.warn(e);
      canvas.hidden = true;
    });

  if (opts.start.kind === 'sample') showSample();
  else void load(opts.start.at, opts.start.exact);

  return () => {
    disposed = true;
    ctl?.abort();
    ro?.disconnect();
    scene?.dispose();
    map?.dispose();
    scene = null;
    map = null;
  };
}
