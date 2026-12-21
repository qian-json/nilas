// SAMPLE DATA for the scene dev page and its tests: made up, not weather.
// Snow follows the model's rule: snow past what the ice can float floods into white ice.

import { snowItCanCarry } from '../src/core/ice/model';
import type { IceDay, IceStory } from '../src/core/types';

const START = Date.UTC(2025, 10, 25);
const DAYS = 56;
const FREEZE = 10; // day index the lake skins over
const SNOWFALLS: Record<number, number> = { 22: 6, 38: 5 }; // day index: cm of settled snow that lands
const THAW = [30, 33]; // a mild spell
export const TODAY = 41;

const iso = (i: number) => new Date(START + i * 86_400_000).toISOString().slice(0, 10);
const r1 = (x: number) => Math.round(x * 10) / 10;

export function sampleStory(): IceStory {
  const days: IceDay[] = [];
  let mid = 0;
  let white = 0;
  let snow = 0;
  for (let i = 0; i < DAYS; i++) {
    const frozen = i >= FREEZE;
    if (frozen) {
      const thaw = i >= THAW[0] && i <= THAW[1];
      const insulate = snow > 0 ? 0.55 : 1;
      mid = thaw ? Math.max(0, mid - 0.9) : mid + (1.6 / Math.sqrt(1 + mid * 0.35)) * insulate;
      snow += SNOWFALLS[i] ?? 0;
      if (thaw) snow = Math.max(0, snow - 2);
      // As in the model: snow past what the ice can float pushes it under, and the slush freezes into white ice.
      const excess = snow - snowItCanCarry(mid);
      if (excess > 0) {
        snow -= excess;
        white += excess;
        mid += excess;
      }
    }
    const w = Math.min(white, mid);
    days.push({
      date: iso(i),
      frozen,
      ice: { low: r1(mid * 0.72), mid: r1(mid), high: r1(mid * 1.3) },
      whiteIceCm: r1(w),
      snowOnTopCm: frozen ? r1(snow) : 0,
      forecast: i > TODAY,
    });
  }
  return {
    freezeUp: { early: iso(FREEZE - 3), likely: iso(FREEZE), late: iso(FREEZE + 4) },
    days,
    today: days[TODAY],
    verdict: 'maybe-drill',
  };
}
