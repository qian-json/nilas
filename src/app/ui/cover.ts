// The loading screen: dark water and a red line that fills, in index.html so that it shows before anything
// else. It stays until the fonts and the pictures of the first screen are ready. On the home screen the line
// lies where the 4 inch line will be, and the dark opens from above like light through ice (hero.ts).
// It comes back, shorter, each time the home screen is built again: on the way back from a lake.

/** The longest wait, ms. After that the page shows as it is, and the rest comes in later. */
const MOST_MS = 4000;
/** How long the dark takes to open, the first time and on the way back; the same as in index.html. */
const DAWN_MS = { first: 1900, again: 1000 } as const;
const FONTS = ['850 40px "Big Shoulders Variable"', '400 17px "Schibsted Grotesk Variable"', '700 17px "Schibsted Grotesk Variable"'];

/** One time that the loading screen is there. */
interface Round { waits: Promise<unknown>[]; shown: Promise<void>; lift(): void; state: 'down' | 'lifting' | 'up' }
function start(): Round {
  let lift = () => {};
  const shown = new Promise<void>((done) => { lift = done; });
  return { waits: [], shown, lift, state: 'down' };
}
let round = start();
/** The loading screen as index.html has it, for the next time. */
let spare: HTMLElement | null = null;

/** Resolves when the page shows. Ask again after cover(). */
export const shown = (): Promise<void> => round.shown;

/** Keeps the loading screen until p ends, well or not. Once the page shows this does nothing. */
export function coverUntil(p: Promise<unknown>): void {
  if (round.state !== 'up') round.waits.push(p.catch(() => {}));
}

/** Puts the loading screen back, before a screen is built that takes a moment. While it is still there it stays. */
export function cover(): void {
  if (round.state !== 'up') return;
  round = start();
  document.getElementById('cover')?.remove();
  if (!spare) return;
  const el = spare.cloneNode(true) as HTMLElement;
  el.classList.add('again');
  document.body.append(el);
}

/** Takes the loading screen away once everything given to coverUntil is ready. home: the home screen is under it. */
export async function uncover(home: boolean): Promise<void> {
  const mine = round;
  if (mine.state !== 'down') return;
  mine.state = 'lifting';
  const el = document.getElementById('cover');
  spare ??= (el?.cloneNode(true) as HTMLElement | undefined) ?? null;
  const fonts = document.fonts ? FONTS.map((f) => document.fonts.load(f).catch(() => [])) : [];
  await Promise.race([Promise.all([...mine.waits, ...fonts]), new Promise((r) => setTimeout(r, MOST_MS))]);
  // Two frames, so that the page under the cover is drawn with all of it. A tab in the background draws none.
  await Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), new Promise((r) => setTimeout(r, 150))]);
  mine.state = 'up';
  const line = el?.querySelector<HTMLElement>('b');
  // The line runs on from where it is.
  if (line) {
    line.style.width = getComputedStyle(line).width;
    void line.offsetWidth;
    line.style.width = '';
  }
  // The way back can end further down the page, where the line and the dawn have no place.
  const dawn = home && scrollY < innerHeight / 2;
  el?.classList.add('up', dawn ? 'dawn' : 'plain');
  setTimeout(() => el?.remove(), dawn ? DAWN_MS[el?.classList.contains('again') ? 'again' : 'first'] : 400);
  mine.lift();
}
