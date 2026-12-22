// The lake screen. It composes the components and runs the load; the parts live in their own files.
import type { IceStory, Lake, LatLon } from '../../core/types';
import { createBandReadout } from './bandReadout';
import { creditsBlock, type Credits } from './credits';
import { createDayStrip } from './dayStrip';
import { h, setText } from './dom';
import { loadLakeStory, nightWindow, type NightWindow, type Step, type StoryDeps } from './flow';
import { answerDayText, dayAriaText, zoomForArea } from './format';
import { howButton } from './howSheet';
import { createIceStage } from './iceStage';
import { createLakeBar } from './lakeBar';
import { layoutLake } from './layout';
import { shareLink, type Route } from './link';
import { SAMPLE_LAKE, SAMPLE_STORY, SAMPLE_TODAY } from './sample';
import { estimateState, lakeState, lakeStatus, type LakeOutcome } from './screenState';
import { createStatusPanel } from './statusPanel';
import { createVerdictPanel } from './verdictPanel';
import { WORDS } from './words';

interface MapHandle { setView(c: LatLon, z: number): void; onPick(cb: (p: LatLon) => void): void; showLake(l: Lake | null): void; dispose(): void }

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
  /** Called when the shown place changes, so the address bar can follow. osmId: the search result's OSM id, if any. */
  onRoute(r: Route, osmId?: string): void;
  /** The data credits, drawn at the end of the readout (after the map on phones). None: nothing is drawn. */
  credits?: Credits | null;
  /** Opens the sheet "How Nilas estimates the ice, and its limits" from the top bar and under the answer. */
  onHow?(opener: HTMLElement): void;
}

const PICK_ZOOM = 12;

/** Renders the lake screen into root and returns its cleanup. */
export function renderLakeView(root: HTMLElement, opts: LakeViewOpts): () => void {
  let disposed = false;
  let ctl: AbortController | null = null;
  let map: MapHandle | null = null;
  let shown: { lake: Lake; story: IceStory; today: string; route: Route; win: NightWindow } | null = null;
  let last: { at: LatLon; exact: boolean; osmId?: string } | null = null;

  const onHow = opts.onHow?.bind(opts);
  const bar = createLakeBar(() => opts.onBack(), onHow);
  // One line above the readout for an estimate that does not come from today's live weather:
  // the sample's made-up weather, or a demo lake's saved weather when the weather service failed.
  const badge = h('p', { class: 'badge', hidden: '' });
  const band = createBandReadout();
  const panel = createVerdictPanel(band, onHow ? howButton('link how-link', onHow) : null); // link under the answer
  // At the end of the readout: below the answer on wide screens, after the map on phones (mobile.css).
  const credits = creditsBlock(opts.credits);
  if (credits) panel.el.append(credits);
  const status = createStatusPanel((a) => (a === 'sample' ? showSample() : last && void load(last.at, last.exact, last.osmId)));
  // The 3D cut (or the flat one without WebGL) with the status box on top. When it is ready the growth can play.
  const stage = createIceStage(status.el, () => reveal());
  const linesNote = h('p', { class: 'lines-note', hidden: '' }, WORDS.linesNote);
  const strip = createDayStrip(showDay);
  strip.dragOn(stage.el, '.status');
  const mapEl = h('div', { class: 'map' });

  root.append(h('main', { class: 'lake' }, bar.el, badge, panel.el, stage.el, linesNote, strip.el, mapEl));
  const unLayout = layoutLake({ root });

  function showDay(i: number): void {
    if (!shown) return;
    const day = shown.story.days[i];
    panel.setAway(i !== shown.win.today, answerDayText(day, shown.today, opts.today())); // the answer stays today's
    strip.mark(i, day ? dayAriaText(day, shown.today) : null);
    band.show(day, shown.today);
    stage.showDay(i, day, strip.dragging());
  }

  function setState(o: LakeOutcome): void {
    const s = lakeState(o);
    if (s) status.show(lakeStatus(s));
  }

  /** today: the day the estimate is for. note: the badge line, if any. osmId: passed on to onRoute. */
  function show(lake: Lake, story: IceStory, today: string, route: Route, note: string | null = null, osmId?: string): void {
    const win = nightWindow(story) ?? { first: 0, today: 0, last: 0 };
    shown = { lake, story, today, route, win };
    const weather = route.kind === 'sample' ? 'sample' : note ? 'saved' : 'live';
    panel.show(lake.name, story, today, estimateState(story, weather).name);
    const badgeText = route.kind === 'sample' ? WORDS.sampleBadge : note;
    setText(badge, badgeText ?? '');
    badge.hidden = !badgeText;
    bar.setLink(() => shareLink(location.href, route));
    linesNote.hidden = false;
    strip.setStory(story, win);

    // The verdict lands when the scene's ice has finished growing to today. Without a scene yet,
    // it waits for the scene to load (or fail) and starts the growth.
    panel.hold();
    stage.setStory(story, win);
    if (stage.ready()) reveal();
    showDay(win.today);
    map?.showLake(lake);
    map?.setView(lake.center, zoomForArea(lake.areaKm2));
    status.clear();
    opts.onRoute(route, osmId);
  }

  /** Lands the verdict when the growth replay to today ends. */
  function reveal(): void {
    if (!shown) return;
    panel.reveal(stage.settle(shown.story, shown.win.today));
  }

  function clearShown(): void {
    shown = null;
    panel.clear();
    strip.clear();
    stage.clear();
    linesNote.hidden = true;
    bar.setLink(null);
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
    last = { at, exact, osmId };
    clearShown();
    let step: Step = 'lake';
    setState({ kind: 'loading', step });
    try {
      const result = await loadLakeStory(at, opts.today(), opts.deps, {
        signal: mine.signal,
        onStep: (s) => setState({ kind: 'loading', step: (step = s) }),
        osmId,
      });
      if (mine.signal.aborted || disposed) return;
      // A point that was not picked on the water may be where the user stands: link the lake's center instead.
      // With saved weather, result.today is the day the copy was saved, so that day reads as the estimate's day.
      const route: Route = { kind: 'lake', at: exact ? at : result.lake.center };
      show(result.lake, result.story, result.today, route, result.saved?.note ?? null, osmId);
    } catch (e) {
      if (mine.signal.aborted || disposed) return;
      const s = lakeState({ kind: 'error', error: e, step, exact });
      if (!s) return;
      if (s.name !== 'no-lake' && s.name !== 'river' && s.name !== 'sea') console.warn(e);
      else map?.setView(at, PICK_ZOOM);
      status.show(lakeStatus(s));
    }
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
      } else if (last) {
        map.setView(last.at, PICK_ZOOM);
      }
    })
    .catch((e) => {
      console.warn(e);
      mapEl.hidden = true;
    });

  if (opts.start.kind === 'sample') showSample();
  else void load(opts.start.at, opts.start.exact, opts.start.osmId);

  return () => {
    disposed = true;
    ctl?.abort();
    panel.dispose();
    bar.dispose();
    unLayout();
    stage.dispose();
    map?.dispose();
    map = null;
  };
}
