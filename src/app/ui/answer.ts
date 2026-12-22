// Today's answer as plain data: the colour of the field, its lines, the reason under it and the full
// text for the collapsed details. Pure, so tests can reach every answer without a DOM.
import type { HeldBackReason, IceStory } from '../../core/types';
import { bandParts, dayLabel, freezeText, iceAmountText, rangeParts } from './format';
import { estimateState, type WeatherSource } from './screenState';
import { ANSWER_WORDS, CAUTION_SHORT, SAY, VERDICT_SHORT, answerSentences, heldBackShort } from './words';

/** The colour of the field. stop: red. drill: yellow orange. water: blue, no ice. frost: no answer (loading, errors). */
export type Tone = 'stop' | 'drill' | 'water' | 'frost';

export interface Answer {
  tone: Tone;
  /** The largest line on the screen. */
  headline: string;
  /** The range under the headline, "0 to 7 inches today" with "0 to 17 cm". Null when there is no amount to show. */
  range: { inches: string; cm: string } | null;
  /** A second instruction in the field, on a lake with no ice. */
  sub: string | null;
  /** Why, in one or two short sentences. */
  reason: string;
  /** One sentence per caution of the safety review. */
  notes: string[];
  /** True when the block and the day chart describe this water, so the screen draws them. */
  picture: boolean;
  /** The full text of the answer, for the details: the answer, each caution, the middle estimate, the freeze-up dates. */
  full: string[];
}

/** Reasons that replace the whole answer: the estimate does not describe this water, or not today. */
const NO_ESTIMATE: ReadonlySet<HeldBackReason> = new Set<HeldBackReason>(['salt-water', 'sea-bay', 'flowing-water', 'stale-weather']);

/** The sentences after the first one. */
const afterFirst = (s: string) => s.slice(s.indexOf('. ') + 2);

/**
 * day: the day the answer is for. realToday: the viewer's date. They differ for saved and sample
 * weather, and the field then names the date and does not say "today".
 */
export function answerFor(story: IceStory, day: string, realToday: string, weather: WeatherSource = 'live'): Answer {
  const state = estimateState(story, weather).name;
  const when = day === realToday ? ANSWER_WORDS.today : ANSWER_WORDS.on(dayLabel(day));
  const band = story.today?.ice ?? null;
  const p = band ? rangeParts(band) : null;
  const mid = band ? bandParts(band)?.mid : null;
  const notes = (story.cautions ?? []).map((id) => CAUTION_SHORT[id]).filter((s): s is string => !!s);
  const full = answerSentences(story, band ? iceAmountText(band) : null, p ? SAY.iceLow(p.inLo, p.cmLo) : undefined);
  const freeze = freezeText(story, day);

  if (state === 'open-water') {
    return {
      tone: 'water', headline: ANSWER_WORDS.noIce(when), range: null, sub: VERDICT_SHORT['open-water'],
      reason: freeze, notes, picture: false, full,
    };
  }
  const reason = story.heldBack?.reason;
  const held = heldBackShort(reason);
  if (state === 'no-data' || (reason && NO_ESTIMATE.has(reason))) {
    return {
      tone: 'stop', headline: VERDICT_SHORT['not-yet'], range: null, sub: null,
      reason: held ? afterFirst(held) : ANSWER_WORDS.reasonNoData, notes, picture: false, full,
    };
  }
  const range = p
    ? { inches: `${ANSWER_WORDS.inches(p.inLo, p.inHi)} ${when}`, cm: ANSWER_WORDS.cm(p.cmLo, p.cmHi) }
    : { inches: `${ANSWER_WORDS.traceInches} ${when}`, cm: ANSWER_WORDS.traceCm };
  const low = p ? ANSWER_WORDS.low(p.inLo, p.cmLo) : ANSWER_WORDS.low(0, 0);
  const more = [...full, ...(mid ? [ANSWER_WORDS.middle(mid.inches, mid.cm)] : []), freeze];
  if (state === 'maybe-drill') {
    return {
      tone: 'drill', headline: VERDICT_SHORT['maybe-drill'], range, sub: null,
      reason: ANSWER_WORDS.reasonDrill(low), notes, picture: true, full: more,
    };
  }
  return {
    tone: 'stop', headline: VERDICT_SHORT['not-yet'], range, sub: null,
    reason: held ? afterFirst(held) : ANSWER_WORDS.reasonStop(low), notes, picture: true, full: more,
  };
}
