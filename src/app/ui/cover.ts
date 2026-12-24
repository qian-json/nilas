// The loading screen: the mark on dark water, in index.html so that it shows before anything else. It stays
// until the fonts and the pictures of the first screen are ready, so the page appears whole.

/** The longest wait, ms. After that the page shows as it is, and the rest comes in later. */
const MOST_MS = 4000;
const FONTS = ['850 40px "Big Shoulders Variable"', '400 17px "Schibsted Grotesk Variable"', '700 17px "Schibsted Grotesk Variable"'];

const waits: Promise<unknown>[] = [];
let lift = () => {};
/** Resolves when the page shows. */
export const uncovered = new Promise<void>((done) => { lift = done; });
let up = false;

/** Keeps the loading screen until p ends, well or not. After the first screen this does nothing. */
export function coverUntil(p: Promise<unknown>): void {
  if (!up) waits.push(p.catch(() => {}));
}

/** Takes the loading screen away once everything given to coverUntil is ready. */
export async function uncover(): Promise<void> {
  const fonts = document.fonts ? FONTS.map((f) => document.fonts.load(f).catch(() => [])) : [];
  await Promise.race([Promise.all([...waits, ...fonts]), new Promise((r) => setTimeout(r, MOST_MS))]);
  // Two frames, so that the page under the cover is drawn with all of it. A tab in the background draws none.
  await Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), new Promise((r) => setTimeout(r, 150))]);
  up = true;
  const el = document.getElementById('cover');
  el?.classList.add('up');
  setTimeout(() => el?.remove(), 400);
  lift();
}
