// The icon set: 24 px outlines with a 2 px stroke, drawn in the text colour. Every icon is hidden from
// screen readers; the button that holds it carries the name.
import { h } from './dom';

const PATHS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  up: '<path d="M5 15l7-7 7 7"/>',
  down: '<path d="M5 9l7 7 7-7"/>',
  share: '<path d="M12 15V3M7.5 7.5L12 3l4.5 4.5M5 12v8h14v-8"/>',
  save: '<path d="M6 3.5h12V20.5l-6-5-6 5z"/>',
  locate: '<circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5.4 5 5.4 13 0 18M12 3c-5.4 5-5.4 13 0 18"/>',
  map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): HTMLElement {
  const el = h('span', { class: `icon icon-${name}`, 'aria-hidden': 'true' });
  el.innerHTML =
    '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" ' +
    `stroke-linecap="square" stroke-linejoin="miter">${PATHS[name]}</svg>`;
  return el;
}

/** A 44 px button that shows only an icon. label is its accessible name and tooltip. */
export function iconButton(name: IconName, label: string, className = ''): HTMLButtonElement {
  const cls = className ? `icon-btn ${className}` : 'icon-btn';
  return h('button', { type: 'button', class: cls, 'aria-label': label, title: label }, icon(name));
}
