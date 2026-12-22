import { joinUnits } from './units';

type Kid = Node | string | null | undefined | false;

/** Tiny element builder: h('p', { class: 'x' }, 'text', child). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> | null = null,
  ...kids: Kid[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const k of kids) if (k || k === '') el.append(typeof k === 'string' ? joinUnits(k) : k);
  return el;
}

/** Writes text into el; a number and its unit stay on one line. */
export function setText(el: HTMLElement, text: string): void {
  const t = joinUnits(text);
  if (el.textContent !== t) el.textContent = t;
}

/** Sets CSS custom properties, e.g. setVars(el, { '--at': '40%' }). */
export function setVars(el: HTMLElement, vars: Record<string, string | number>): void {
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, String(v));
}

/** True when the viewer asked the system for less motion. */
export function prefersStill(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
