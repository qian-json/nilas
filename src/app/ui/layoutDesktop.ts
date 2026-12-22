// Desktop-only behaviour. The desktop layout itself is in ../style/desktop.css.
import type { Layout } from './layout';

export const desktop: Layout = {
  name: 'desktop',
  home({ search }) {
    // With a mouse or trackpad, at any width, the search box takes focus at once, without scrolling.
    // On touch screens it does not, so the keyboard does not open until the person taps.
    if (typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches) search.focus({ preventScroll: true });
  },
};
