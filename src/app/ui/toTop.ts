// The small button at the edge of the first page that goes back up to the first screen. It shows once that screen
// has scrolled away. It is the last thing in the page and sticks to the window's lower edge (landing.css).
import { h, prefersStill } from './dom';
import { icon } from './icons';
import { LAND_WORDS } from './words';

/** It shows from this part of the window's height on. */
const FROM = 0.9;

export function goUp(): void {
  scrollTo({ top: 0, behavior: prefersStill() ? 'auto' : 'smooth' });
}

export function createToTop(): { el: HTMLElement; dispose(): void } {
  const el = h('button', { type: 'button', class: 'to-top', 'aria-label': LAND_WORDS.up, title: LAND_WORDS.up }, icon('up'));
  el.addEventListener('click', goUp);
  const look = () => { el.classList.toggle('shown', scrollY > innerHeight * FROM); };
  addEventListener('scroll', look, { passive: true });
  addEventListener('resize', look);
  look();
  return {
    el,
    dispose() {
      removeEventListener('scroll', look);
      removeEventListener('resize', look);
    },
  };
}
