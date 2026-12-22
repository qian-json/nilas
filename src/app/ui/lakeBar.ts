// The lake screen's top bar: back to search, copy a link, and the copy confirmation.
import { h, setText } from './dom';
import { HOW_WORDS, WORDS } from './words';

/** How long the copy confirmation stays, in ms. */
const COPIED_MS = 4000;

export interface LakeBar {
  el: HTMLElement;
  /** Shows the share button. link: the address to copy, or null to hide the button. */
  setLink(link: (() => string) | null): void;
  dispose(): void;
}

/** onHow: opens the sheet "How Nilas estimates the ice, and its limits". Without it the bar has no sheet button. */
export function createLakeBar(onBack: () => void, onHow?: (opener: HTMLElement) => void): LakeBar {
  const back = h('button', { type: 'button', class: 'back' }, WORDS.back);
  const share = h('button', { type: 'button', class: 'share', hidden: '' }, WORDS.share);
  // A 44 px round button with a lowercase i (design concept A); its name is the full sentence.
  const how = onHow
    ? h('button', { type: 'button', class: 'how-icon', 'aria-label': HOW_WORDS.openShort, title: HOW_WORDS.title, 'aria-haspopup': 'dialog' },
      h('span', { 'aria-hidden': 'true' }, 'i'))
    : null;
  how?.addEventListener('click', () => onHow?.(how));
  // The copy confirmation is a sentence, so it goes on its own line under the buttons, not into a button.
  const copied = h('p', { class: 'copied', role: 'status' });
  const el = h('header', { class: 'bar' }, back, share, how, copied);
  let link: (() => string) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  back.addEventListener('click', () => onBack());
  share.addEventListener('click', async () => {
    if (!link) return;
    const url = link();
    try {
      await navigator.clipboard.writeText(url);
      setText(copied, WORDS.copied);
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        setText(copied, '');
      }, COPIED_MS);
    } catch {
      window.prompt(WORDS.sharePrompt, url);
    }
  });

  return {
    el,
    setLink(l) {
      link = l;
      share.hidden = !l;
    },
    dispose() {
      if (timer !== null) clearTimeout(timer);
    },
  };
}
