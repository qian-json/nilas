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
  /** Says something beside the map, until the next lake. */
  say(text: string): void;
  dispose(): void;
}

export function createLakeMap(onPick: (p: LatLon) => void): LakeMap {
  const hint = h('p', { class: 'map-hint', role: 'status' }, MORE_WORDS.mapHint);
  const box = h('div', { class: 'map' });
  const heading = h('h2', { id: 'map-heading' }, MORE_WORDS.mapHeading);
  const el = h('section', { class: 'place', 'aria-labelledby': 'map-heading' }, heading, hint, box);
  let map: MapHandle | null = null;
  let disposed = false;
  let asked = false;
  let lake: Lake | null = null;
  let at: LatLon | null = null;

  /** True when the map is the next step: the person has to tap a lake. mobile.css then makes the map taller. */
  function setPicking(on: boolean): void {
    el.classList.toggle('picking', on);
    setText(heading, on ? MORE_WORDS.mapHeadingNone : MORE_WORDS.mapHeading);
    setText(hint, on ? MORE_WORDS.mapHintNone : MORE_WORDS.mapHint);
  }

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
        map = createMap(box, { center, zoom: PICK_ZOOM, wheel: true });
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
      setPicking(false);
      sync();
    },
    lookAt(p, noLake = false) {
      lake = null;
      at = p;
      setPicking(noLake);
      sync();
    },
    say(text) { setText(hint, text); },
    dispose() {
      disposed = true;
      map?.dispose();
      map = null;
    },
  };
}
