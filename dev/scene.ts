// Dev page for the scene. SAMPLE DATA: the story in scene.sample.ts is made up, not weather.

import '@fontsource-variable/schibsted-grotesk/wght.css';
import { createIceScene } from '../src/app/scene';
import { stateAt } from '../src/app/scene/layout';
import { sampleStory, TODAY } from './scene.sample';

const canvas = document.getElementById('ice') as HTMLCanvasElement;
const slider = document.getElementById('day') as HTMLInputElement;
const play = document.getElementById('play') as HTMLButtonElement;
const again = document.getElementById('again') as HTMLButtonElement;
const readout = document.getElementById('readout') as HTMLSpanElement;

const story = sampleStory();
const ice = createIceScene(canvas);
// ?day=N opens on night N with no growth replay, for screenshots of one state.
const dayParam = new URLSearchParams(location.search).get('day');
const asked = dayParam === null || dayParam === '' ? NaN : Number(dayParam);
const START = Number.isInteger(asked) && asked >= 0 && asked < story.days.length ? asked : TODAY;
if (START !== TODAY) ice.setDay(START);
ice.setStory(story);

slider.max = String(story.days.length - 1);
slider.value = String(START);

function show(i: number): void {
  const d = story.days[i];
  const state = stateAt(story, i);
  const inch = (cm: number) => (cm / 2.54).toFixed(1);
  const when = `${d.date}${d.forecast ? ' (forecast)' : ''}`;
  readout.textContent = `[${state}] ` + (d.frozen
    ? `${when}: the sample has ${inch(d.ice.low)} to ${inch(d.ice.high)} inches (${d.ice.low} to ${d.ice.high} cm) of ice and ${d.snowOnTopCm} cm of snow. The block draws solid ice to the low estimate, a see-through range to the high estimate, and the middle estimate, ${inch(d.ice.mid)} inches (${d.ice.mid} cm), as a dashed line.`
    : `${when}: the sample has open water.`);
}
show(START);

// While the pointer drags the slider, the ice follows it with no tween. Keys still ease.
let dragging = false;
slider.addEventListener('pointerdown', () => (dragging = true));
window.addEventListener('pointerup', () => (dragging = false));
window.addEventListener('pointercancel', () => (dragging = false));

slider.addEventListener('input', () => {
  const i = Number(slider.value);
  ice.setDay(i, { immediate: dragging });
  show(i);
});

const PLAY = 'Play the nights';
const PAUSE = 'Pause the nights';
let timer = 0;
play.addEventListener('click', () => {
  if (timer) {
    clearInterval(timer);
    timer = 0;
    play.textContent = PLAY;
    return;
  }
  play.textContent = PAUSE;
  let i = Number(slider.value) >= story.days.length - 1 ? 0 : Number(slider.value);
  timer = window.setInterval(() => {
    i++;
    if (i >= story.days.length) {
      clearInterval(timer);
      timer = 0;
      play.textContent = PLAY;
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

// For layout checks from the console: window.nilasScene.metrics().
(window as unknown as { nilasScene: typeof ice }).nilasScene = ice;
