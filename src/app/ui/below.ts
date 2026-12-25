// What goes on under the pictures: the sections after the winter stand in the same water. Here are the light in the dark
// ones and the moment a section comes into view. Without a script, on paper and with less motion asked for, everything is there at once.
import { h, prefersStill } from './dom';

/** How far el has to be above the lower edge of the window before it begins, part of the window. */
const INTO = 0.16;
/** A page that moves by itself shows el near the lower edge first. Higher up than this, the person jumped there. */
const JUMPED = 0.45;

/**
 * Puts the class "wait" on el while it is under the window. When el scrolls in, "come" takes its place
 * and begin runs, once. After a jump both are gone and el stands there whole.
 */
export function arrive(el: HTMLElement, begin?: () => void): () => void {
  if (typeof IntersectionObserver !== 'function' || prefersStill()) return () => {};
  el.classList.add('wait');
  const seen = new IntersectionObserver((all) => {
    const now = all[all.length - 1]!;
    if (!now.isIntersecting) return;
    seen.disconnect();
    el.classList.remove('wait');
    if (now.boundingClientRect.top < innerHeight * JUMPED) return;
    el.classList.add('come');
    begin?.();
  }, { rootMargin: `0px 0px -${INTO * 100}% 0px` });
  seen.observe(el);
  return () => seen.disconnect();
}

/** The light through the ice. It moves only while the section can be seen. */
export function water(section: HTMLElement): () => void {
  if (typeof IntersectionObserver !== 'function' || prefersStill()) return () => {};
  section.prepend(h('div', { class: 'drift', 'aria-hidden': 'true' }, h('i')));
  // It starts a little before the section shows, so that its layers are drawn by then.
  const seen = new IntersectionObserver((all) => section.classList.toggle('seen', all[all.length - 1]!.isIntersecting), { rootMargin: '40% 0px' });
  seen.observe(section);
  return () => seen.disconnect();
}
