// Phone-only behaviour. The phone layout itself is in ../style/mobile.css.
import { h } from './dom';
import type { Layout } from './layout';
import { WORDS } from './words';

export const mobile: Layout = {
  name: 'mobile',
  lake({ root }) {
    // On phones this one-line notice replaces the app's estimate footer (mobile.css hides that one);
    // a tap opens the full notice. Wide screens keep the footer and never show this.
    root.append(
      h('details', { class: 'notice', 'data-foot': '' },
        h('summary', null, WORDS.estimateShort),
        h('p', null, WORDS.estimate),
      ),
    );
  },
};
