import { describe, expect, test } from 'vitest';
import {
  addDays, dateRangeText, dayAriaText, dayKind, dayLabel, dayLabelWithYear, freezeText, iceAmountText,
  rangeParts, todayISO, zoomForArea,
} from '../../src/app/ui/format';
import { joinUnits } from '../../src/app/ui/units';
import { SAY, WORDS, answerSentences } from '../../src/app/ui/words';
import type { Band, IceDay, IceStory } from '../../src/core/types';

describe('rangeParts', () => {
  test('widens outward in both units', () => {
    expect(rangeParts({ low: 8.2, mid: 10, high: 12.9 })).toEqual({ inLo: 3, inHi: 6, cmLo: 8, cmHi: 13 });
  });
  test('no ice below half a centimetre', () => {
    expect(rangeParts({ low: 0, mid: 0, high: 0.2 })).toBeNull();
    expect(rangeParts({ low: 0, mid: 0, high: Number.NaN })).toBeNull();
  });
  test('thin ice never reads as zero inches at the top', () => {
    expect(rangeParts({ low: 0, mid: 1, high: 1.5 })).toEqual({ inLo: 0, inHi: 1, cmLo: 0, cmHi: 2 });
  });
  test('equal ends collapse', () => {
    expect(iceAmountText({ low: 10, mid: 10, high: 10 })).toBe('4 inches (10 cm)');
  });
  test('negative low ends clamp to zero', () => {
    expect(rangeParts({ low: -3, mid: 1, high: 4 })).toEqual({ inLo: 0, inHi: 2, cmLo: 0, cmHi: 4 });
  });
  test('a high end under the 10 cm minimum never reads as 4 inches or 10 cm, and never reads thinner than it is', () => {
    expect(iceAmountText({ low: 0, mid: 4, high: 9.02 })).toBe('0 to 3.6 inches (0 to 9.1 cm)');
    for (let cm = 7; cm < 10; cm += 0.05) {
      const p = rangeParts({ low: 0, mid: 1, high: cm })!;
      expect(p.inHi, String(cm)).toBeLessThan(4);
      expect(p.cmHi, String(cm)).toBeLessThan(10);
      if (cm < 9.9) expect(Math.min(p.cmHi, p.inHi * 2.54), String(cm)).toBeGreaterThanOrEqual(cm - 0.01);
    }
    expect(rangeParts({ low: 0, mid: 1, high: 10 })).toEqual({ inLo: 0, inHi: 4, cmLo: 0, cmHi: 10 });
  });
});

describe('iceAmountText', () => {
  test('writes both units in a sentence form', () => {
    expect(iceAmountText({ low: 8.2, mid: 10, high: 12.9 })).toBe('3 to 6 inches (8 to 13 cm)');
  });
  test('a trace of ice and no ice', () => {
    expect(iceAmountText({ low: 0, mid: 0.1, high: 0.3 })).toBe('less than half an inch (less than 1 cm)');
    expect(iceAmountText({ low: 0, mid: 0, high: 0 })).toBeNull();
    expect(iceAmountText({ low: 0, mid: 0, high: Number.NaN })).toBeNull();
  });
});

describe('the full answer with the numbers of a band', () => {
  const answer = (verdict: IceStory['verdict'], b: Band | null) => {
    const p = b && rangeParts(b);
    return answerSentences({ verdict }, b && iceAmountText(b), p ? SAY.iceLow(p.inLo, p.cmLo) : undefined)[0];
  };
  const thin: Band = { low: 7.9, mid: 12, high: 17.1 };
  const thick: Band = { low: 11.5, mid: 15, high: 19.2 };

  test('open water', () => {
    expect(answer('open-water', { low: 0, mid: 0, high: 0 })).toBe('Nilas estimates that this lake has no ice today.');
  });
  test('under 4 inches uses the numbers and the DNR rule', () => {
    expect(answer('not-yet', thin)).toBe(
      'Nilas estimates 3 to 7 inches (7 to 18 cm) of ice on this lake today. Do not walk on this ice. ' +
        'The Minnesota DNR (Department of Natural Resources) says to stay off ice thinner than 4 inches (10 cm). ' +
        'Nilas uses this number for lakes in every state and country. ' +
        'The low end of this estimate, 3 inches (7 cm), is below the 4-inch (10 cm) minimum.',
    );
  });
  test('possibly 4 inches or more says drill and measure, never yes', () => {
    const s = answer('maybe-drill', thick);
    expect(s).toMatch(/^Nilas estimates 4 to 8 inches \(11 to 20 cm\) of ice on this lake today\./);
    expect(s).toMatch(/8 inches \(20 cm\) for white ice/);
    expect(s).toMatch(/^Nilas estimates 4 to 8 inches \(11 to 20 cm\) of ice on this lake today\. Drill a hole and measure the ice before you walk on it\. /);
    expect(s).toContain('The low end of this estimate, 4 inches (11 cm), is at or above the 4-inch (10 cm) minimum.');
    expect(s.toLowerCase()).not.toMatch(/safe|you can walk|good to go/);
  });
  test('no band or no number: no estimate, stay off', () => {
    expect(answer('not-yet', null)).toMatch(/^Nilas has no weather data for today/);
    expect(answer('maybe-drill', { low: Number.NaN, mid: Number.NaN, high: Number.NaN })).toMatch(/Do not walk on this ice/);
  });
});

test('dayLabel ignores the viewer time zone', () => {
  expect(dayLabel('2026-01-03')).toBe('3 January');
  expect(dayLabel('nonsense')).toBe('nonsense');
});

test('dateRangeText', () => {
  expect(dateRangeText('2025-12-14', '2025-12-14')).toBe('on 14 December');
  expect(dateRangeText('2025-12-12', '2025-12-19')).toBe('between 12 and 19 December');
  expect(dateRangeText('2025-11-28', '2025-12-03')).toBe('between 28 November and 3 December');
  expect(dateRangeText('2025-12-19', '2025-12-12')).toBe('between 12 and 19 December');
});

test('dates', () => {
  expect(addDays('2025-12-30', 3)).toBe('2026-01-02');
  expect(addDays('2026-03-10', -1)).toBe('2026-03-09');
  expect(todayISO(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
});

test('zoom shrinks as lakes grow and stays in bounds', () => {
  expect(zoomForArea(0.01)).toBe(16);
  expect(zoomForArea(40)).toBeGreaterThan(zoomForArea(1100));
  expect(zoomForArea(1e9)).toBe(7);
  expect(zoomForArea(0)).toBe(14);
});

describe('story helpers', () => {
  const day = (date: string, forecast: boolean, ice: Band = { low: 0, mid: 0, high: 0 }): IceDay => ({
    date, frozen: ice.high > 0, ice, whiteIceCm: 0, snowOnTopCm: 0, forecast,
  });
  const base: IceStory = {
    freezeUp: { early: null, likely: null, late: null },
    days: [day('2026-01-01', false), day('2026-01-02', false), day('2026-01-03', true)],
    today: null,
    verdict: 'open-water',
  };

  test('freezeText gives the date range in the right tense', () => {
    expect(freezeText(base, '2026-01-02')).toBe('The estimate has no freeze-over by 3 January, the last day of the forecast.');
    expect(freezeText(base, '2026-01-03')).toBe(WORDS.noFreeze);
    const s = { ...base, freezeUp: { early: '2025-12-05', likely: '2025-12-08', late: '2025-12-12' } };
    expect(freezeText(s, '2026-01-02')).toBe('Nilas estimates that this lake froze over between 5 and 12 December.');
    expect(freezeText(s, '2025-12-01')).toBe(
      'Nilas estimates that this lake will freeze over between 5 and 12 December. These dates come from the weather forecast.',
    );
    expect(freezeText(s, '2025-12-08')).toMatch(/^Nilas estimates that this lake froze over, or will freeze over, between 5 and 12 December\./);
    const one = { ...base, freezeUp: { early: null, likely: '2025-12-08', late: null } };
    expect(freezeText(one, '2026-01-02')).toBe('Nilas estimates that this lake froze over on 8 December.');
    expect(freezeText(one, '2025-12-01')).toBe('Nilas estimates that this lake will freeze over on 8 December. This date comes from the weather forecast.');
  });

  test('a day is past, today or forecast', () => {
    const today = '2026-01-02';
    expect(dayKind(base.days[0], today)).toBe('past');
    expect(dayKind(base.days[1], today)).toBe('today');
    expect(dayKind(base.days[2], today)).toBe('forecast');
  });

  test('scrubber aria text carries the numbers', () => {
    const iced = day('2026-01-03', true, { low: 8.2, mid: 10, high: 12.9 });
    expect(dayAriaText(iced, '2026-01-02')).toBe('3 January, forecast: an estimated 3 to 6 inches (8 to 13 cm) of ice.');
    expect(dayAriaText(base.days[0], '2026-01-02')).toBe('1 January, past: no ice.');
  });
});

test('a number and its unit stay on one line, and so does a short amount in brackets', () => {
  const plain = (s: string) => joinUnits(s).replaceAll('\u00a0', '_');
  expect(plain('The low end is 10 inches (26 cm). By 29 December: 0 to 11 inches (0 to 26 cm).'))
    .toBe('The low end is 10_inches (26_cm). By 29_December: 0 to 11_inches (0_to_26_cm).');
  expect(plain('Rain of 1 mm (0.04 in) fell above 0 °C (32 °F).')).toBe('Rain of 1_mm (0.04_in) fell above 0_°C (32_°F).');
  expect(plain('3 lakes, 2 members, 5 kids')).toBe('3 lakes, 2 members, 5 kids');
});

test('dayLabelWithYear includes the year and ignores the viewer time zone', () => {
  expect(dayLabelWithYear('2026-12-21')).toBe('21 December 2026');
  expect(dayLabelWithYear('2027-01-03')).toBe('3 January 2027');
  expect(dayLabelWithYear('nonsense')).toBe('nonsense');
});
