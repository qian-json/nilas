// The safety track's sentences follow notes/wording.md and never say the ice will hold anyone.
import { expect, test } from 'vitest';
import { CAUTION_WORDS, HELD_BACK_WORDS, SAFETY_SAY, SAY } from '../../src/app/ui/words';
import { COLD_DROP_C, HEAVY_SNOW_CM, NEW_ICE_DAYS, RAIN_MM, THAW_WINDOW_DAYS } from '../../src/core/safety';
import type { HeldBackReason } from '../../src/core/types';

const amount = SAY.iceAmount(4, 8, 12, 20);
const reasons = Object.keys(HELD_BACK_WORDS) as HeldBackReason[];
const all = [
  ...Object.values(HELD_BACK_WORDS),
  ...Object.values(CAUTION_WORDS),
  ...reasons.map((r) => SAFETY_SAY.verdictHeldBack(amount, r)),
];

test('every held-back reason and caution has a sentence', () => {
  expect(reasons.sort()).toEqual([
    'decaying-ice', 'flowing-water', 'grows-today', 'heavy-snow', 'new-ice', 'rain', 'salt-water', 'sea-bay', 'slush', 'stale-weather', 'thaw', 'white-ice',
  ]);
  expect(Object.keys(CAUTION_WORDS)).toEqual(['white-ice-counted', 'cold-drop', 'melts-today', 'no-outline', 'filled-weather', 'ice-on-open-water']);
});

test('no safety sentence calls ice safe or says it will hold', () => {
  for (const s of all) expect(s.toLowerCase(), s).not.toMatch(/safe|solid|good to go|trust|guarantee|will hold|strong enough/);
});

test('safety sentences follow the wording rules', () => {
  for (const s of all) {
    expect(s, s).toMatch(/^[A-Z].*\.$/);
    expect(s, s).not.toMatch(/[—–→←…~]/);
    expect(s, s).not.toMatch(/\b[A-Z]{4,}\b/);
    expect(s.toLowerCase(), s).not.toMatch(/\b(just|simply|really|truly|only|still|maybe|probably|likely|definitely)\b/);
    if (/4 inches/.test(s)) expect(s, s).toMatch(/Minnesota DNR/);
  }
});

test('a held-back answer tells the person to stay off and never says the low end is under 4 inches of total ice', () => {
  for (const r of reasons) {
    const s = SAFETY_SAY.verdictHeldBack(amount, r);
    expect(s).toMatch(/^Nilas estimates 4 to 8 inches \(12 to 20 cm\) of ice on this lake today\./);
    expect(s).toMatch(/^Nilas estimates [^.]+\. Do not walk on this ice\. /);
    expect(s).not.toMatch(/The low end of this estimate is under 4 inches/);
  }
});

test('the early-ice and decaying-ice sentences give the rules\' numbers and name their source', () => {
  expect(HELD_BACK_WORDS['new-ice']).toContain(`formed ${NEW_ICE_DAYS} days ago or less`);
  expect(HELD_BACK_WORDS['new-ice']).toMatch(/Minnesota DNR/);
  expect(HELD_BACK_WORDS['decaying-ice']).toContain(`on at least 1 of the last ${THAW_WINDOW_DAYS} days`);
  expect(HELD_BACK_WORDS['decaying-ice']).toMatch(/Minnesota DNR says that ice thickness guidelines do not apply to honeycomb ice/);
});

test('the recent-weather sentences give the rules\' numbers and name their source', () => {
  expect(HELD_BACK_WORDS.thaw).toMatch(/above 0 °C \(32 °F\) for a whole day/);
  expect(HELD_BACK_WORDS.thaw).toMatch(/US Army cold regions lab says ice loses strength when the air stays above 0 °C for 24 hours or more/);
  expect(HELD_BACK_WORDS.rain).toContain(`Rain of ${RAIN_MM} mm (0.04 in) or more`);
  expect(HELD_BACK_WORDS.rain).toMatch(/Wisconsin DNR/);
  expect(HELD_BACK_WORDS.slush).toMatch(/stay off the ice until this slush has frozen through/);
  expect(HELD_BACK_WORDS['heavy-snow']).toContain(`New snow of ${HEAVY_SNOW_CM} cm (6 in) or more`);
  expect(CAUTION_WORDS['cold-drop']).toContain(`fell by ${COLD_DROP_C} °C (18 °F) or more`);
  expect(CAUTION_WORDS['cold-drop']).toMatch(/stay brittle for 24 hours or more/);
  for (const s of [HELD_BACK_WORDS.thaw, HELD_BACK_WORDS.rain, HELD_BACK_WORDS['heavy-snow']]) expect(s).toContain('The weather for today comes from the forecast.');
});

test('the melts-today caution says the ice melts during today and tells the person to stay off', () => {
  expect(CAUTION_WORDS['melts-today']).toMatch(/had ice at the start of today/);
  expect(CAUTION_WORDS['melts-today']).toMatch(/Minnesota DNR says that ice thickness guidelines do not apply to honeycomb ice/);
  expect(CAUTION_WORDS['melts-today']).toMatch(/Do not walk on any ice that is left\.$/);
});

test('the water-body sentences give the action second, name their source and do not call the water a lake', () => {
  for (const r of ['salt-water', 'sea-bay', 'flowing-water'] as const) {
    const s = HELD_BACK_WORDS[r];
    expect(s, r).toMatch(/^On OpenStreetMap, [^.]+\. Do not walk on this ice\. /);
    expect(s, r).toMatch(/its numbers are not for this water\./);
    expect(s, r).not.toMatch(/this lake/);
  }
  expect(HELD_BACK_WORDS['salt-water']).toMatch(/salt water ice is not as strong as fresh water ice/);
  expect(HELD_BACK_WORDS['flowing-water']).toMatch(/Minnesota DNR says that ice over a current is often dangerous/);
  expect(CAUTION_WORDS['no-outline']).toMatch(/no shore outline for this lake/);
});

test('the stale-weather answer gives the action second and states no amount', () => {
  const s = HELD_BACK_WORDS['stale-weather'];
  expect(s).toMatch(/^[^.]+\. Do not walk on this ice\. /);
  expect(s).not.toMatch(/inch|cm/);
  expect(CAUTION_WORDS['filled-weather']).toMatch(/today or the day before/);
});
