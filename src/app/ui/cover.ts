// The loading screen: dark water and a red line that fills, in index.html so that it shows before anything
// else. It stays until the fonts and the pictures of the first screen are ready. On the home screen the line
// lies where the 4 inch line will be, and the dark opens from above like light through ice (hero.ts).

/** The longest wait, ms. After that the page shows as it is, and the rest comes in later. */
const MOST_MS = 4000;
/** How long the dark takes to open; the same as in index.html. */
const DAWN_MS = 1900;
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
/** home: the first screen is under it. */
export async function uncover(home: boolean): Promise<void> {
  const fonts = document.fonts ? FONTS.map((f) => document.fonts.load(f).catch(() => [])) : [];
  await Promise.race([Promise.all([...waits, ...fonts]), new Promise((r) => setTimeout(r, MOST_MS))]);
  // Two frames, so that the page under the cover is drawn with all of it. A tab in the background draws none.
  await Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), new Promise((r) => setTimeout(r, 150))]);
  up = true;
  const el = document.getElementById('cover');
  const line = el?.querySelector<HTMLElement>('b');
  // The line runs on from where it is.
  if (line) {
    line.style.width = getComputedStyle(line).width;
    void line.offsetWidth;
    line.style.width = '';
  }
  el?.classList.add('up', home ? 'dawn' : 'plain');
  setTimeout(() => el?.remove(), home ? DAWN_MS : 400);
  lift();
}
