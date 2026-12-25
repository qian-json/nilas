// The lake screen. It composes the parts and runs the load; the parts live in their own files. Order on the page: the
// answer field, the reason, the block and the day chart, the steps, the map, the rows that open. desktop.css puts the picture (with no ice, the map) in a second column.
import type { IceStory, Lake, LatLon } from '../../core/types';
import { answerFor } from './answer';
import { createAnswerField } from './answerField';
import type { Credits } from './credits';
import { createDayChart } from './dayChart';
import { demoLakeFor } from './demo';
import { h } from './dom';
import { loadLakeStory, nightWindow, type NightWindow, type Step, type StoryDeps } from './flow';
import { createIceStage } from './iceStage';
import { createLakeMap } from './lakeMap';
import { layoutLake } from './layout';
import { createLead } from './lead';
import { shareLink, type Route } from './link';
import { createMore } from './more';
import { count } from '../count';
import { isSaved, rememberLake, toggleSaved, type RecentLake } from './recent';
import { SAMPLE_LAKE, SAMPLE_STORY, SAMPLE_TODAY } from './sample';
import { lakeState, lakeStatus, type LakeOutcome } from './screenState';
import { createSteps } from './steps';
import { WORDS } from './words';

export type LakeStart =
  /**
   * exact: the point is known to be water. If not and no lake is found, ask for a tap instead of erroring.
   * osmId: the OSM id of a lake picked from search results, with that result's centre as `at`.
   * name: the lake's name when a list already had it.
   */
  | { kind: 'load'; at: LatLon; exact: boolean; osmId?: string; name?: string }
  | { kind: 'sample' };

export interface LakeViewOpts {
  start: LakeStart;
  deps: StoryDeps;
  today(): string;
  /** Where a search result is, "Itasca, Minnesota", by its OSM id. */
  placeOf?(osmId: string): string | undefined;
  onBack(): void;
  /** Called when the shown place changes, so the address bar can follow. osmId: the search result's OSM id, if any. */
  onRoute(r: Route, osmId?: string): void;
  /** The screen has its answer (picture: with the drawing of the ice), or knows that there is none (null). */
  onShown?(lake: Lake | null, picture: boolean): void;
  /** The data credits, in a row that opens at the end of the screen. */
  credits?: Credits | null;
  /** Opens the sheet "How Nilas estimates the ice, and its limits". */
  onHow?(opener: HTMLElement): void;
}

/**
 * What fills the screen under the field. loading: only the map. picture: the block and the day chart.
 * plain: an answer with no picture, so the map takes its place (no ice, no estimate). failed: no answer
 * and no lake outline (no lake found, or a lookup or download failed).
 */
type View = 'loading' | 'picture' | 'plain' | 'failed';

/** Renders the lake screen into root and returns its cleanup. */
export function renderLakeView(root: HTMLElement, opts: LakeViewOpts): () => void {
  let disposed = false;
  let ctl: AbortController | null = null;
  let shown: { lake: Lake; story: IceStory; win: NightWindow } | null = null;
  let kept: Parameters<typeof show> | null = null; // the answer that a click on land leaves there
  let last: { at: LatLon; exact: boolean; osmId?: string; name?: string } | null = null;

  const field = createAnswerField(() => opts.onBack(), (a) => {
    if (a === 'sample') showSample();
    else if (last) void load(last.at, last.exact, last.osmId, last.name);
  });
  const lead = createLead();
  const stage = createIceStage();
  const chart = createDayChart(showDay);
  chart.dragOn(stage.stage);
  const picture = h('div', { class: 'picture' }, stage.el, chart.el);
  const steps = createSteps();
  const pick = (p: LatLon) => {
    window.scrollTo(0, 0);
    void load(p, true);
  };
  const map = createLakeMap(pick);
  const more = createMore(opts.credits, opts.onHow?.bind(opts));
  const main = h('main', { class: 'lake' }, field.el, lead.el, picture, steps.el, map.el, more.el);

  root.append(main);
  setView('loading');
  const unLayout = layoutLake({ root, view: () => ({ lake: shown?.lake ?? null, at: last?.at ?? null }), onPick: pick });

  function setView(v: View): void {
    main.setAttribute('data-view', v);
    // Without an answer the map is the next step, so it comes right after the message and the notice after it.
    (v === 'loading' || v === 'failed' ? map.el : field.el).after(lead.el);
    picture.hidden = v !== 'picture';
  }

  function showDay(i: number): void {
    if (!shown) return;
    chart.mark(i);
    stage.showDay(i, shown.story.days[i], chart.dragging(), i !== shown.win.today);
  }

  function setState(o: LakeOutcome): void {
    const s = lakeState(o);
    if (s) field.showStatus(lakeStatus(s), last?.name ?? null);
  }

  /** today: the day the estimate is for. note: the badge line, if any. osmId: passed on to onRoute. */
  function show(lake: Lake, story: IceStory, today: string, route: Route, note: string | null = null, osmId?: string): void {
    const win = nightWindow(story) ?? { first: 0, today: 0, last: 0 };
    shown = { lake, story, win };
    kept = [lake, story, today, route, note, osmId];
    const a = answerFor(story, today, opts.today(), route.kind === 'sample' ? 'sample' : note ? 'saved' : 'live');
    field.showAnswer(lake.name, a);
    field.setLink(() => shareLink(location.href, route));
    lead.show(a, route.kind === 'sample' ? WORDS.sampleBadge : note);
    steps.show(story, a);
    steps.el.hidden = false;
    more.setWhy(a.full);

    setView(a.picture ? 'picture' : 'plain');
    if (a.picture) {
      chart.setStory(story, win, opts.today());
      stage.setStory(story, win);
      showDay(win.today);
    }
    map.showLake(lake);
    opts.onShown?.(lake, a.picture);
    if (route.kind === 'lake') {
      const entry: RecentLake = {
        name: lake.name ?? WORDS.unnamed, at: route.at,
        place: demoLakeFor(route.at, lake.id)?.place ?? (osmId ? opts.placeOf?.(osmId) : undefined), date: today, verdict: story.verdict,
        low: a.range && story.today ? story.today.ice.low : null, high: a.range && story.today ? story.today.ice.high : null,
      };
      rememberLake(entry);
      field.setSave({ on: isSaved(entry), toggle: () => { const on = toggleSaved(entry); if (on) count('save'); return on; } });
    } else field.setSave(null);
    opts.onRoute(route, osmId);
  }

  function clearShown(): void {
    shown = null;
    lead.clear();
    steps.el.hidden = true;
    more.setWhy(null);
    chart.clear();
    stage.clear();
    field.setLink(null);
    field.setSave(null);
    setView('loading');
  }

  function showSample(): void {
    ctl?.abort();
    show(SAMPLE_LAKE, SAMPLE_STORY, SAMPLE_TODAY, { kind: 'sample' });
  }

  async function load(at: LatLon, exact: boolean, osmId?: string, name?: string): Promise<void> {
    ctl?.abort();
    const mine = (ctl = new AbortController());
    last = { at, exact, osmId, name: name ?? demoLakeFor(at)?.name };
    clearShown();
    map.lookAt(at);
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
      const route: Route = { kind: 'lake', at: exact ? at : result.lake.center };
      show(result.lake, result.story, result.today, route, result.saved?.note ?? null, osmId);
      count('lake');
    } catch (e) {
      if (mine.signal.aborted || disposed) return;
      const s = lakeState({ kind: 'error', error: e, step, exact });
      if (!s) return;
      if (s.name === 'no-lake' && kept) return void (show(...kept), map.say(WORDS.noLakeThere));
      if (['no-lake', 'river', 'sea'].includes(s.name)) map.lookAt(at, true); else console.warn(e);
      field.showStatus(lakeStatus(s), s.name === 'no-lake' ? null : last?.name ?? null);
      setView('failed');
      opts.onShown?.(null, false);
    }
  }

  if (opts.start.kind === 'sample') showSample();
  else void load(opts.start.at, opts.start.exact, opts.start.osmId, opts.start.name);

  return () => {
    disposed = true;
    ctl?.abort();
    field.dispose();
    chart.dispose();
    unLayout();
    stage.dispose();
    map.dispose();
  };
}
