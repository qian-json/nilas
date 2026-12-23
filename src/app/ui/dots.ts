// The held-out test as one dot for each reading. The red dots are the share of the readings where the ice
// was thinner than the low end of the estimate. They stand together at the end: the picture shows how
// many there are, and says nothing about which lake each one is from.
import { h } from './dom';

export interface DotCounts { side: number; red: number }

/** 1,681 readings fill a square of 41 by 41. A count that is no square leaves the last row short. */
export function dotCounts(readings: number, thinnerPct: number): DotCounts {
  return { side: Math.ceil(Math.sqrt(readings)), red: Math.round((readings * thinnerPct) / 100) };
}

export function testDots(readings: number, thinnerPct: number): HTMLElement {
  const { side, red } = dotCounts(readings, thinnerPct);
  const dot = (i: number, cls: string) => `<circle class="${cls}" cx="${(i % side) + 0.5}" cy="${Math.floor(i / side) + 0.5}" r="0.34"/>`;
  const el = h('div', { class: 'dots', 'aria-hidden': 'true' });
  let marks = '';
  for (let i = 0; i < readings; i++) marks += dot(i, i < readings - red ? 'd' : 'd thin');
  el.innerHTML = `<svg viewBox="0 0 ${side} ${side}">${marks}</svg>`;
  return el;
}
