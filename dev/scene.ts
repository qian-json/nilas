// Dev page for the scene. SAMPLE DATA: the story below is made up, not weather.

import { createIceScene } from '../src/app/scene';
import type { IceDay, IceStory } from '../src/core/types';

const START = Date.UTC(2025, 10, 25);
const DAYS = 56;
const FREEZE = 10; // day index the lake skins over
const SNOW = 22; // a snowfall that floods into white ice
const THAW = [30, 33]; // a mild spell
const TODAY = 41;

const iso = (i: number) => new Date(START + i * 86_400_000).toISOString().slice(0, 10);
const r1 = (x: number) => Math.round(x * 10) / 10;

function sampleStory(): IceStory {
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
      if (i === SNOW) snow = 12;
      if (i > SNOW && i < SNOW + 4 && snow > 4) {
        snow -= 2.2;
        white += 1.4;
      }
      if (thaw) snow = Math.max(0, snow - 2);
      if (i === THAW[1] + 5) snow = 5;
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

const canvas = document.getElementById('ice') as HTMLCanvasElement;
const slider = document.getElementById('day') as HTMLInputElement;
const play = document.getElementById('play') as HTMLButtonElement;
const again = document.getElementById('again') as HTMLButtonElement;
const readout = document.getElementById('readout') as HTMLSpanElement;

const story = sampleStory();
const ice = createIceScene(canvas);
ice.setStory(story);

slider.max = String(story.days.length - 1);
slider.value = String(TODAY);

function show(i: number): void {
  const d = story.days[i];
  const inch = (cm: number) => (cm / 2.54).toFixed(1);
  const range = d.frozen
    ? `${inch(d.ice.low)} to ${inch(d.ice.high)} inches (${d.ice.low} to ${d.ice.high} cm), drawn at ${inch(d.ice.mid)} inches`
    : 'open water';
  readout.textContent = `${d.date}${d.forecast ? ', forecast' : ''}: ${range}`;
}
show(TODAY);

slider.addEventListener('input', () => {
  const i = Number(slider.value);
  ice.setDay(i);
  show(i);
});

let timer = 0;
play.addEventListener('click', () => {
  if (timer) {
    clearInterval(timer);
    timer = 0;
    play.textContent = 'Play';
    return;
  }
  play.textContent = 'Pause';
  let i = Number(slider.value) >= story.days.length - 1 ? 0 : Number(slider.value);
  timer = window.setInterval(() => {
    i++;
    if (i >= story.days.length) {
      clearInterval(timer);
      timer = 0;
      play.textContent = 'Play';
      return;
    }
    slider.value = String(i);
    ice.setDay(i);
    show(i);
  }, 220);
});

// Replays the growth from freeze-up to today, as when a story loads.
again.addEventListener('click', () => {
  ice.setStory(story);
  slider.value = String(TODAY);
  show(TODAY);
});

window.addEventListener('resize', () => ice.resize());
window.addEventListener('pagehide', () => ice.dispose());
