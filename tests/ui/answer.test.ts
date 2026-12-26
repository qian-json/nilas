// The answer field: which colour, headline and range each kind of answer gets, on real saved weather
// and on made-up stories, and that no answer reads as leave to walk.
import { describe, expect, test } from 'vitest';
import { answerFor } from '../../src/app/ui/answer';
import { DEMO_LAKES } from '../../src/app/ui/demo';
import { createLead } from '../../src/app/ui/lead';
import { stepsFor } from '../../src/app/ui/steps';
import { CAUTION_WORDS, HELD_BACK_WORDS, WORDS } from '../../src/app/ui/words';
import { growIce } from '../../src/core/ice';
import type { HeldBackReason, IceStory } from '../../src/core/types';
import { loadSnapshot } from '../../src/data';
import { readRepo } from './css';
import { fake, installFakeDom } from './fakeDom';

const DAY = '2026-12-22';

function story(over: Partial<IceStory>, low = 12, high = 20): IceStory {
  const today = { date: DAY, frozen: true, ice: { low, mid: (low + high) / 2, high }, whiteIceCm: 0, snowOnTopCm: 0, forecast: false };
  return { freezeUp: { early: null, likely: null, late: null }, days: [today], today, verdict: 'maybe-drill', ...over };
}

async function demo(i: number) {
  const s = (await loadSnapshot(DEMO_LAKES[i].name))!;
  return { story: growIce(s.weather, s.lake, s.savedOn), day: s.savedOn };
}

describe('the three example lakes', () => {
  test('Lake Mendota: no ice, no picture, and the field still says not to walk', async () => {
    const d = await demo(0);
    const a = answerFor(d.story, d.day, d.day);
    expect(a).toMatchObject({ tone: 'water', headline: 'Nilas estimates no ice today', range: null, picture: false });
    expect(a.sub).toMatch(/^Do not walk/);
  });

  test('Lake Bemidji: do not walk, with the range and the reason', async () => {
    const d = await demo(1);
    const a = answerFor(d.story, d.day, d.day);
    expect(a.tone).toBe('stop');
    expect(a.headline).toMatch(/^Do not walk/);
    expect(a.range!.inches).toMatch(/^\d+ to \d+ inches today$/);
    expect(a.reason).toContain('4 inches (10 cm)');
    expect(a.picture).toBe(true);
  });

  test('Frame Lake: likely thick enough, and drill first', async () => {
    const d = await demo(2);
    const a = answerFor(d.story, d.day, d.day);
    expect(a.tone).toBe('drill');
    expect(a.headline).toBe('This ice is likely thick enough');
    expect(a.reason).toMatch(/Drill a hole and measure the ice first/);
  });
});

describe('answers in words', () => {
  test('saved weather: the field names the day and never says "today"', () => {
    const a = answerFor(story({}), DAY, '2027-01-03', 'saved');
    expect(a.range!.inches).toBe('4 to 8 inches on 22 December');
    expect(answerFor(story({ verdict: 'open-water' }), DAY, '2027-01-03', 'saved').headline).toBe('Nilas estimates no ice on 22 December');
  });

  test('the middle estimate is in the details only', () => {
    const a = answerFor(story({}), DAY, DAY);
    expect(a.full.join(' ')).toContain('The middle estimate is');
    expect([a.headline, a.range!.inches, a.reason].join(' ')).not.toMatch(/middle/);
  });

  test('the details start with what the page has not said, and say each caution, the limits and the rule in full', () => {
    const freezeUp = { early: '2026-11-28', likely: '2026-12-01', late: '2026-12-03' };
    const a = answerFor(story({ freezeUp, cautions: ['cold-drop'] }), DAY, DAY);
    expect(a.full[0]).toMatch(/froze over between 28 November and 3 December/);
    expect(a.full[1]).toMatch(/^The middle estimate is/);
    const all = a.full.join(' ');
    for (const s of [CAUTION_WORDS['cold-drop'], 'cannot see springs, moving water', 'Do not walk on ice that you have not measured.', 'the minimum of 4 inches (10 cm)']) expect(all).toContain(s);
    for (const s of [a.headline, a.reason, WORDS.estimateShort]) expect(all).not.toContain(s);
    for (const p of a.full) expect(p.length, p).toBeLessThan(520);
  });

  test('water the estimate does not describe gets no range and no picture', () => {
    for (const reason of ['salt-water', 'sea-bay', 'flowing-water', 'stale-weather'] as HeldBackReason[]) {
      const a = answerFor(story({ verdict: 'not-yet', heldBack: { reason } as IceStory['heldBack'] }), DAY, DAY);
      expect(a.tone, reason).toBe('stop');
      expect(a.range, reason).toBeNull();
      expect(a.picture, reason).toBe(false);
      expect(a.reason.length, reason).toBeGreaterThan(20);
    }
  });

  test('a held-back answer is red even when the low end is over 4 inches', () => {
    const a = answerFor(story({ verdict: 'not-yet', heldBack: { reason: 'thaw' } as IceStory['heldBack'] }), DAY, DAY);
    expect(a.tone).toBe('stop');
    expect(a.full.join(' ')).toContain(HELD_BACK_WORDS.thaw.slice(0, 40));
  });

  test('no line in any answer says that the ice will hold', () => {
    const all = [story({}), story({ verdict: 'not-yet' }, 2, 6), story({ verdict: 'open-water' }), story({ verdict: 'not-yet', today: null })]
      .map((s) => answerFor(s, DAY, DAY)).flatMap((a) => [a.headline, a.reason, a.sub ?? '', ...a.full]);
    for (const s of all) expect(s).not.toMatch(/\bsafe|\bsolid\b|\btrust|guarantee|you can walk/i);
  });
});

describe('what to do next', () => {
  test('drill: measure, stay off thin ice, repeat. Do not walk: the same after a wait', () => {
    const drill = stepsFor({}, { tone: 'drill', picture: true });
    const stop = stepsFor({}, { tone: 'stop', picture: true });
    expect(drill.numbered && stop.numbered).toBe(true);
    expect(stop.lines.slice(1)).toEqual(drill.lines);
    expect(drill.lines.join(' ')).toContain('4 inches (10 cm)');
    expect(drill.lines.join(' ')).toContain('8 inches (20 cm)');
  });

  test('no ice: what to do about ice a person can see', () => {
    // The field over it says the first sentence of the caution, so the two together say all of it.
    const water = answerFor(story({ verdict: 'open-water' }), DAY, DAY);
    const lines = stepsFor({}, water).lines.join(' ');
    expect(water.sub).toBe('Do not walk on any ice on this lake');
    expect(CAUTION_WORDS['ice-on-open-water']).toBe(`Do not walk on any ice you can see on this lake. ${lines}`);
    expect(lines).toMatch(/^Nilas estimates the lake as a whole/);
  });
});

test('while another day is chosen, the drawing and the chart name that day; the answer stays the answer for its own day', () => {
  const lake = readRepo('src/app/ui/lakeView.ts');
  expect(lake).toContain('stage.showDay(i, shown.story.days[i], chart.dragging(), i !== shown.win.today)');
  // Choosing a day never touches the field: only show() writes the answer.
  expect(lake.match(/field\.showAnswer\(/g)).toHaveLength(1);
  expect(lake.slice(lake.indexOf('function showDay('), lake.indexOf('function setState('))).not.toContain('field.');
  expect(readRepo('src/app/ui/iceStage.ts')).toContain('dayName.hidden = !away || !d;');
});

test('the notice is under the answer in every state, also before there is one', () => {
  const { uninstall } = installFakeDom();
  try {
    const lead = createLead();
    const kids = fake(lead.el).children;
    expect(kids.filter((k) => !k.hidden).map((k) => k.textContent)).toEqual([WORDS.estimateShort]);
    lead.show({ reason: 'Because.', notes: ['A note.'] }, 'Saved weather.');
    expect(kids.filter((k) => !k.hidden).map((k) => k.className)).toEqual(['reason', 'notes', 'notice', 'badge']);
    lead.clear();
    expect(kids.filter((k) => !k.hidden).map((k) => k.className)).toEqual(['notice']);
  } finally {
    uninstall();
  }
});
