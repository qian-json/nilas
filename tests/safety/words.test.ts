// The safety track's sentences follow notes/wording.md and never say the ice will hold anyone.
import { expect, test } from 'vitest';
import { CAUTION_WORDS, HELD_BACK_WORDS, SAFETY_SAY, SAY } from '../../src/app/ui/words';
import { NEW_ICE_DAYS, THAW_WINDOW_DAYS } from '../../src/core/safety';
import type { HeldBackReason } from '../../src/core/types';

const amount = SAY.iceAmount(4, 8, 12, 20);
const reasons = Object.keys(HELD_BACK_WORDS) as HeldBackReason[];
const all = [
  ...Object.values(HELD_BACK_WORDS),
  ...Object.values(CAUTION_WORDS),
  ...reasons.map((r) => SAFETY_SAY.verdictHeldBack(amount, r)),
];

test('every held-back reason and caution has a sentence', () => {
  expect(reasons.sort()).toEqual(['decaying-ice', 'grows-today', 'new-ice', 'white-ice']);
  expect(Object.keys(CAUTION_WORDS)).toEqual(['white-ice-counted']);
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
    expect(s).toMatch(/Do not walk on this ice\.$/);
    expect(s).not.toMatch(/The low end of this estimate is under 4 inches/);
  }
});

test('the early-ice and decaying-ice sentences give the rules\' numbers and name their source', () => {
  expect(HELD_BACK_WORDS['new-ice']).toContain(`formed ${NEW_ICE_DAYS} days ago or less`);
  expect(HELD_BACK_WORDS['new-ice']).toMatch(/Minnesota DNR/);
  expect(HELD_BACK_WORDS['decaying-ice']).toContain(`on at least 1 of the last ${THAW_WINDOW_DAYS} days`);
  expect(HELD_BACK_WORDS['decaying-ice']).toMatch(/Minnesota DNR says that ice thickness guidelines do not apply to honeycomb ice/);
});
