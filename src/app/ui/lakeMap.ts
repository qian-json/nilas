// The map on the lake screen: the lake's outline, and another lake to tap. The map code loads on its
// own; if it fails, the section goes and the answer stays.
import type { Lake, LatLon } from '../../core/types';
import { h, setText } from './dom';
import { zoomForArea } from './format';
import { MORE_WORDS } from './words';

interface MapHandle { setView(c: LatLon, z: number): void; onPick(cb: (p: LatLon) => void): void; showLake(l: Lake | null): void; dispose(): void }

const PICK_ZOOM = 12;

export interface LakeMap {
  /** <section class="place">: a heading, a hint and .map. */
  el: HTMLElement;
  /** Outlines the lake and fits it. */
  showLake(l: Lake): void;
  /** Centres on a point with no lake outlined. noLake: the hint asks for a tap on the water. */
  lookAt(at: LatLon, noLake?: boolean): void;
  dispose(): void;
}

export function createLakeMap(onPick: (p: LatLon) => void): LakeMap {
  const hint = h('p', { class: 'map-hint' }, MORE_WORDS.mapHint);
  const box = h('div', { class: 'map' });
  const el = h('section', { class: 'place', 'aria-labelledby': 'map-heading' },
    h('h2', { id: 'map-heading' }, MORE_WORDS.mapHeading), hint, box);
  let map: MapHandle | null = null;
  let disposed = false;
  let asked = false;
  let lake: Lake | null = null;
  let at: LatLon | null = null;

  function sync(): void {
    if (map) {
      map.showLake(lake);
      if (lake) map.setView(lake.center, zoomForArea(lake.areaKm2));
      else if (at) map.setView(at, PICK_ZOOM);
      return;
    }
    const center = lake?.center ?? at;
    if (asked || !center) return;
    asked = true;
    import('../map/index')
      .then(({ createMap }) => {
        if (disposed) return;
        map = createMap(box, { center, zoom: PICK_ZOOM });
        map.onPick(onPick);
        sync();
      })
      .catch((e) => {
        console.warn(e);
        el.hidden = true;
      });
  }

  return {
    el,
    showLake(l) {
      lake = l;
      setText(hint, MORE_WORDS.mapHint);
      sync();
    },
    lookAt(p, noLake = false) {
      lake = null;
      at = p;
      setText(hint, noLake ? MORE_WORDS.mapHintNone : MORE_WORDS.mapHint);
      sync();
    },
    dispose() {
      disposed = true;
      map?.dispose();
      map = null;
    },
  };
}
