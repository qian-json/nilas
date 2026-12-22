// The line above the full answer while the scrubber shows another day than the answer's day: the
// answer paragraph describes today, the band follows the scrubber, and the screen says so.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { IceDay } from '../../src/core/types';
import type { BandReadout } from '../../src/app/ui/bandReadout';
import { answerDayText } from '../../src/app/ui/format';
import { createVerdictPanel, type VerdictPanel } from '../../src/app/ui/verdictPanel';
import { ANSWER_DAY_WORDS } from '../../src/app/ui/words';
import { readRepo } from './css';
import { fake, installFakeDom, type FakeElement } from './fakeDom';

const TODAY = '2026-12-22';
const day = (date: string, forecast: boolean, frozen = true): IceDay => ({
  date,
  frozen,
  ice: { low: 0, mid: 17.8, high: 27.9 },
  whiteIceCm: 0,
  snowOnTopCm: 0,
  forecast,
});

describe('answerDayText', () => {
  test('today: no line', () => {
    expect(answerDayText(day(TODAY, false), TODAY, TODAY)).toBeNull();
    expect(answerDayText(undefined, TODAY, TODAY)).toBeNull();
  });

  test('a forecast night names today for the answer and the forecast night for the figures', () => {
    expect(answerDayText(day('2026-12-29', true), TODAY, TODAY)).toBe(
      'This answer is for today, 22 December. The low, middle and high figures are for 29 December, from the forecast.',
    );
  });

  test('a past night names the recorded weather', () => {
    expect(answerDayText(day('2026-12-15', false), TODAY, TODAY)).toBe(
      'This answer is for today, 22 December. The low, middle and high figures are for 15 December, from the recorded weather.',
    );
  });

  test('a day after the answer day counts as forecast even without the forecast flag', () => {
    expect(answerDayText(day('2026-12-24', false), TODAY, TODAY)).toMatch(/24 December, from the forecast\.$/);
  });

  test('a day with no ice says the estimate is no ice, since the band shows no figures then', () => {
    expect(answerDayText(day('2026-12-05', false, false), TODAY, TODAY)).toBe(
      'This answer is for today, 22 December. The estimate for 5 December is no ice, from the recorded weather.',
    );
    expect(answerDayText(day('2026-12-30', true, false), TODAY, TODAY)).toMatch(/The estimate for 30 December is no ice, from the forecast\.$/);
  });

  test('an answer from saved weather is not called today', () => {
    expect(answerDayText(day('2026-12-25', true), '2026-12-21', TODAY)).toBe(
      'This answer is for 21 December. The low, middle and high figures are for 25 December, from the forecast.',
    );
  });

  test('the words follow the wording rules', () => {
    const lines = [true, false].flatMap((answerIsToday) =>
      (['past', 'forecast'] as const).flatMap((shownKind) =>
        [true, false].map((shownIce) =>
          ANSWER_DAY_WORDS.line({ answerDate: '22 December', answerIsToday, shownDate: '29 December', shownKind, shownIce }),
        ),
      ),
    );
    for (const s of lines) {
      expect(s, s).toMatch(/^[A-Z].*\.$/);
      expect(s.toLowerCase(), s).not.toMatch(/safe|solid|good to go|trust|guarantee/);
      expect(s, s).not.toMatch(/[—–→←…~]|->/);
      expect(s, s).not.toMatch(/\b[A-Z]{4,}\b/);
      expect(s.toLowerCase(), s).not.toMatch(/\b(just|simply|really|truly|maybe)\b/);
    }
  });
});

describe('the line in the readout', () => {
  let uninstall: () => void;
  let panel: VerdictPanel;
  let kids: FakeElement[];
  const line = () => kids.find((e) => e.className === 'answer-day')!;

  beforeEach(() => {
    ({ uninstall } = installFakeDom());
    const band = { el: document.createElement('div'), when: document.createElement('p'), show() {} } as unknown as BandReadout;
    panel = createVerdictPanel(band);
    kids = fake(panel.el).children;
  });
  afterEach(() => uninstall());

  test('sits right above the full answer and is hidden at first', () => {
    const names = kids.map((e) => e.className);
    expect(names.indexOf('answer-day')).toBe(names.indexOf('verdict') - 1);
    expect(line().hidden).toBe(true);
  });

  test('past and forecast days show it and grey the answer; today hides it again', () => {
    const past = answerDayText(day('2026-12-15', false), TODAY, TODAY);
    panel.setAway(true, past);
    expect(line().hidden).toBe(false);
    expect(line().textContent).toBe(past);
    expect(fake(panel.el).classList.contains('away')).toBe(true);

    const fc = answerDayText(day('2026-12-29', true), TODAY, TODAY);
    panel.setAway(true, fc);
    expect(line().textContent).toBe(fc);

    panel.setAway(false, answerDayText(day(TODAY, false), TODAY, TODAY));
    expect(line().hidden).toBe(true);
    expect(line().textContent).toBe('');
    expect(fake(panel.el).classList.contains('away')).toBe(false);
  });

  test('away without a line greys the answer and shows no empty line', () => {
    panel.setAway(true, null);
    expect(fake(panel.el).classList.contains('away')).toBe(true);
    expect(line().hidden).toBe(true);
  });

  test('clearing the screen hides it', () => {
    panel.setAway(true, 'This answer is for today, 22 December.');
    panel.clear();
    expect(line().hidden).toBe(true);
  });

  test('the lake screen passes the line for the shown day, with the viewer date', () => {
    expect(readRepo('src/app/ui/lakeView.ts')).toContain(
      'panel.setAway(i !== shown.win.today, answerDayText(day, shown.today, opts.today()));',
    );
  });

  test('on phones it sits right above the full answer', () => {
    const mobile = readRepo('src/app/style/mobile.css');
    const order = (sel: string) => Number(new RegExp(`\\${sel} \\{ order: (\\d+);`).exec(mobile)?.[1]);
    expect(order('.answer-day')).toBe(order('.verdict'));
    expect(mobile.indexOf('.answer-day { order')).toBeLessThan(mobile.indexOf('.verdict { order'));
  });
});
