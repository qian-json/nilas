// The map over the whole screen, for phones: tap a lake and it closes. A native <dialog>, so the page
// behind it is inert, and Esc and the Android back gesture close it. The words and the Close button sit
// at the bottom edge, where the thumb is. The map code loads when it opens.
import type { Lake, LatLon } from '../../core/types';
import { h } from './dom';
import { PHONE_WORDS } from './words';

export interface MapScreenView {
  center: LatLon;
  zoom: number;
  /** The lake to outline, or null. */
  lake: Lake | null;
}

export interface MapScreen {
  /** <dialog class="map-screen">: .map, then .map-panel with the words and the Close button. */
  el: HTMLDialogElement;
  open(view: MapScreenView): void;
  dispose(): void;
}

/** onPick runs with the tapped point, after the map has closed. */
export function createMapScreen(onPick: (at: LatLon) => void): MapScreen {
  const close = h('button', { type: 'button', class: 'btn' }, PHONE_WORDS.closeMap);
  const box = h('div', { class: 'map' });
  const el = h('dialog', { class: 'map-screen', 'aria-labelledby': 'map-screen-title' },
    box,
    h('div', { class: 'map-panel' },
      h('div', null, h('h2', { id: 'map-screen-title' }, PHONE_WORDS.mapTitle), h('p', null, PHONE_WORDS.mapHint)),
      close,
    ),
  );
  let map: { dispose(): void } | null = null;

  close.addEventListener('click', () => el.close());
  el.addEventListener('close', () => {
    map?.dispose();
    map = null;
  });

  return {
    el,
    open(view) {
      if (el.open) return;
      el.showModal();
      close.focus({ preventScroll: true });
      import('../map/index')
        .then(({ createMap }) => {
          if (!el.open || map) return;
          const m = createMap(box, { center: view.center, zoom: view.zoom });
          m.showLake(view.lake);
          m.onPick((at) => {
            el.close();
            onPick(at);
          });
          map = m;
        })
        .catch((e: unknown) => {
          // No map: close, so the person is back at the search and the answer.
          console.warn(e);
          el.close();
        });
    },
    dispose() {
      if (el.open) el.close();
      map?.dispose();
      map = null;
      el.remove();
    },
  };
}
