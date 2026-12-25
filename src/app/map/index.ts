// A small slippy map on one canvas: OpenStreetMap raster tiles, drag, wheel
// and pinch zoom, tap to pick a point, and one lake outline on top.
import type { Lake, LatLon } from '../../core/types';
import {
  MAX_ZOOM, MIN_ZOOM, type Pt, type View,
  centerPlacing, clamp, clampView, fitPoints, isTap, panBy, ringToScreen, tileUrl, toLatLon, toScreen,
  visibleTiles, wheelZoomDelta, zoomAround,
} from './geo';
import { placeSigns, spreadMarks, type MapPin, type PinTarget, type Rect } from './pins';
import { TileCache, imageLoader } from './tiles';
import { LAND_COLOR } from './tone';
import './map.css';

export interface MapOptions {
  center: LatLon;
  zoom: number;
  /** Show the + and - buttons. Default true. */
  controls?: boolean;
  /** A picture of a place: nothing on it can be moved, chosen or reached with the Tab key. */
  still?: boolean;
  /** The wheel zooms without Ctrl or Cmd. Not on the landing page, where the wheel scrolls past the map. */
  wheel?: boolean;
}

export interface MapHandle extends PinTarget {
  /**
   * Centres on c. With no lake outlined, a ring marks c. With one, z is the closest zoom: the map backs
   * off until the whole outline shows.
   */
  setView(c: LatLon, z: number): void;
  /** cb runs with a point that was picked. Below PICK_MIN_ZOOM a tap zooms in on the point first. */
  onPick(cb: (p: LatLon) => void): void;
  /** cb runs now and when a tap changes between zooming in and picking. */
  onReach(cb: (picks: boolean) => void): void;
  showLake(l: Lake | null): void;
  dispose(): void;
}

/**
 * The zoom where a tap picks a lake. Further out, one pixel is more than 200 m and most lakes are
 * smaller than a fingertip, so a tap zooms in on that spot to this level instead.
 */
export const PICK_MIN_ZOOM = 9;

/** The closest zoom that showPins moves the map to. */
const FIT_ZOOM = 9;
/** Room around fitted pins for their signs, px. */
const FIT_PAD = 110;
/** Room around an outlined lake, px. */
const LAKE_PAD = 24;
/** How many zoom levels out the stand-in tiles are: one covers 64 sharp ones. */
const UNDER_LEVELS = 3;
/** How much of a stand-in tile from further out shows over the land. */
const STAND_IN_ALPHA = 0.4;
/** How long the zoom after a tap takes, ms. The same as --dur-fast. */
const GLIDE_MS = 120;

/** The zoom buttons: the glyph shown, the name a screen reader reads, and the zoom step. */
export const ZOOM_BUTTONS = [
  { glyph: '+', label: 'Zoom in', dz: 1 },
  { glyph: '\u2212', label: 'Zoom out', dz: -1 },
] as const;

/** Class names styled in map.css. */
export const MAP_CLASSES = {
  controls: 'nilas-map-controls',
  zoom: 'nilas-map-zoom',
  credit: 'nilas-map-credit',
  canvas: 'nilas-map-canvas',
  focusRing: 'nilas-map-focus',
  pins: 'nilas-map-pins',
  pin: 'nilas-map-pin',
} as const;

/** A colour token from tokens.css, so the canvas and the page share one palette. */
const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export function createMap(el: HTMLElement, opts: MapOptions): MapHandle {
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';

  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', 'Map. Drag to move, scroll or pinch to zoom, tap a lake to choose it. Arrow keys move, plus and minus zoom, Enter picks the middle. On a map of a large area, a tap or Enter zooms in first.');
  Object.assign(canvas.style, {
    position: 'absolute', inset: '0', width: '100%', height: '100%',
    touchAction: 'none', outline: 'none', display: 'block',
  });
  canvas.className = MAP_CLASSES.canvas;
  el.appendChild(canvas);
  // A separate element draws the keyboard focus ring, inside the map edge.
  const focusRing = document.createElement('div');
  focusRing.className = MAP_CLASSES.focusRing;
  focusRing.setAttribute('aria-hidden', 'true');
  el.appendChild(focusRing);
  // The same lakes are in the list beside the map, so screen readers and the Tab key skip these.
  const pinLayer = document.createElement('div');
  pinLayer.className = MAP_CLASSES.pins;
  pinLayer.setAttribute('aria-hidden', 'true');
  el.appendChild(pinLayer);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const color = { land: LAND_COLOR, ice: token('--c-ice'), water: token('--c-water'), page: token('--c-page') };

  const credit = document.createElement('div');
  credit.className = MAP_CLASSES.credit;
  credit.innerHTML = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
  el.appendChild(credit);

  let controls: HTMLDivElement | null = null;
  if (opts.still) {
    el.inert = true;
    credit.textContent = '© OpenStreetMap';
  }
  if (opts.controls !== false && !opts.still) {
    controls = document.createElement('div');
    controls.className = MAP_CLASSES.controls;
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', 'Map zoom');
    for (const { glyph, label, dz } of ZOOM_BUTTONS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = MAP_CLASSES.zoom;
      b.textContent = glyph;
      b.setAttribute('aria-label', label);
      b.title = label;
      b.addEventListener('click', () => zoomBy(dz, center()));
      controls.appendChild(b);
    }
    el.appendChild(controls);
  }

  let view: View = clampView({ center: opts.center, zoom: opts.zoom, width: el.clientWidth || 300, height: el.clientHeight || 300 });
  let lake: Lake | null = null;
  let pickCb: ((p: LatLon) => void) | null = null;
  let reachCb: ((picks: boolean) => void) | null = null;
  let picks = view.zoom >= PICK_MIN_ZOOM;
  let pins: { pin: MapPin; el: HTMLButtonElement; w: number; h: number }[] = [];
  let lit: number | null = null;
  /** The point being looked up, marked until its lake is outlined. */
  let target: LatLon | null = null;
  /** The frame of the zoom after a tap, or 0. */
  let glide = 0;
  let frame = 0;
  let disposed = false;

  const cache = new TileCache<HTMLImageElement | HTMLCanvasElement>({ url: tileUrl, load: imageLoader, onReady: () => redraw(), maxItems: 120 });

  function redraw(): void {
    if (!frame && !disposed) frame = requestAnimationFrame(draw);
  }

  function center(): Pt {
    return { x: view.width / 2, y: view.height / 2 };
  }

  function setViewState(v: View): void {
    if (glide) cancelAnimationFrame(glide);
    glide = 0;
    view = clampView(v);
    reach();
    redraw();
  }

  /** Tells the page, and the pointer's shape, whether a tap picks a lake at this zoom. */
  function reach(): void {
    canvas.dataset.picks = String(view.zoom >= PICK_MIN_ZOOM);
    if (picks === view.zoom >= PICK_MIN_ZOOM) return;
    picks = !picks;
    reachCb?.(picks);
  }

  /** A tap or Enter at a point: picks it, or zooms in on it when the map shows a large area. */
  function choose(at: Pt): void {
    if (view.zoom >= PICK_MIN_ZOOM) {
      target = toLatLon(view, at);
      redraw();
      return pickCb?.(target);
    }
    const from = view;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t0 = performance.now();
    const step = (now: number) => {
      const k = still ? 1 : clamp((now - t0) / GLIDE_MS, 0, 1);
      setViewState(zoomAround({ ...from, width: view.width, height: view.height }, at, from.zoom + (PICK_MIN_ZOOM - from.zoom) * k));
      if (k < 1) glide = requestAnimationFrame(step);
    };
    step(t0);
  }

  /** Moves the marks and their signs to where their lakes are. */
  function drawPins(): void {
    if (!pins.length) return;
    const at = pins.map((q) => toScreen(view, q.pin.at));
    const spots = pins[0].pin.number === undefined ? at : spreadMarks(at);
    const keepOff = chrome();
    // A mark outside the map, or under the credit or the buttons, is left out and takes no room.
    const inside = spots.map((p) => p.x >= 0 && p.y >= 0 && p.x <= view.width && p.y <= view.height &&
      !keepOff.some((r) => p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1));
    const boxes = pins.map((q, i) => ({ p: inside[i] ? spots[i] : { x: -1e6, y: 0 }, w: q.w, h: q.h, numbered: q.pin.number !== undefined }));
    const sides = placeSigns(boxes, { width: view.width, height: view.height, keepOff }, lit);
    pins.forEach((q, i) => {
      q.el.hidden = !inside[i];
      q.el.dataset.side = sides[i];
      q.el.style.transform = `translate(${Math.round(spots[i].x)}px, ${Math.round(spots[i].y)}px)`;
    });
  }

  /** What lies over the map: the hint beside it in the page, the zoom buttons and the credit. */
  function chrome(): Rect[] {
    const o = el.getBoundingClientRect();
    const hint = el.parentElement?.querySelector('.map-hint') ?? null;
    return [hint, controls, credit].flatMap((e) => {
      const r = e?.getBoundingClientRect();
      return r && r.width > 0 ? [{ x0: r.left - o.left, x1: r.right - o.left, y0: r.top - o.top, y1: r.bottom - o.top }] : [];
    });
  }

  function measurePins(): void {
    for (const q of pins) {
      const sign = q.el.firstElementChild as HTMLElement;
      q.w = sign.offsetWidth || q.w; // 0 while the pin is hidden
      q.h = sign.offsetHeight || q.h;
    }
  }

  function makePin(pin: MapPin): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.tabIndex = -1;
    b.className = MAP_CLASSES.pin;
    b.dataset.tone = pin.tone;
    if (pin.number !== undefined) b.dataset.number = String(pin.number);
    const sign = document.createElement('span');
    const name = document.createElement('span');
    const note = document.createElement('span');
    name.className = 'pin-name';
    note.className = 'pin-note';
    name.textContent = pin.name;
    note.textContent = pin.note;
    sign.className = 'pin-sign';
    sign.append(name, note);
    b.append(sign);
    b.addEventListener('click', () => pin.onOpen());
    b.addEventListener('pointerenter', () => light(pins.findIndex((q) => q.el === b)));
    b.addEventListener('pointerleave', () => light(null));
    return b;
  }

  /** Turns one pin's sign dark and places it before the others. */
  function light(i: number | null): void {
    if (lit !== null) pins[lit]?.el.classList.remove('lit');
    lit = i !== null && pins[i] ? i : null;
    if (lit !== null) pins[lit].el.classList.add('lit');
    redraw();
  }

  function zoomBy(dz: number, at: Pt): void {
    setViewState(zoomAround(view, at, view.zoom + dz));
  }

  function resize(): void {
    const w = el.clientWidth, h = el.clientHeight;
    if (w === 0 || h === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    view = clampView({ ...view, width: w, height: h });
    if (frame) cancelAnimationFrame(frame);
    draw(); // draw now so a resize never flashes empty
  }

  /** A stand-in from cached tiles one level down or a few levels up while the real one loads. */
  function drawFallback(z: number, x: number, y: number, sx: number, sy: number, size: number): boolean {
    if (z < MAX_ZOOM) {
      const kids = [0, 1, 2, 3].map((i) => cache.peek(z + 1, x * 2 + (i & 1), y * 2 + (i >> 1)));
      if (kids.every(Boolean)) {
        const h = size / 2;
        kids.forEach((img, i) => ctx.drawImage(img!, sx + (i & 1) * h, sy + (i >> 1) * h, h, h));
        return true;
      }
    }
    for (let up = 1; up <= 4 && z - up >= 0; up++) {
      const f = 2 ** up;
      const img = cache.peek(z - up, Math.floor(x / f), Math.floor(y / f));
      if (!img) continue;
      const sub = 256 / f;
      // Faint: its place names are several times too large.
      ctx.globalAlpha = STAND_IN_ALPHA;
      ctx.drawImage(img, (x % f) * sub, (y % f) * sub, sub, sub, sx, sy, size, size);
      ctx.globalAlpha = 1;
      return true;
    }
    return false;
  }

  function draw(): void {
    frame = 0;
    if (disposed) return;
    const dpr = canvas.width / Math.max(1, view.width);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = color.land;
    ctx.fillRect(0, 0, view.width, view.height);
    ctx.imageSmoothingEnabled = true;

    const tiles = visibleTiles(view);
    let missing = false;
    for (const t of tiles) {
      const img = cache.get(t.z, t.x, t.y);
      if (img) ctx.drawImage(img, t.sx, t.sy, t.size, t.size);
      else {
        missing = true;
        drawFallback(t.z, t.x, t.y, t.sx, t.sy, t.size);
      }
    }
    // A few tiles from further out cover the whole view, so they come first and stand in for the rest.
    cache.want(missing ? [...visibleTiles(view, UNDER_LEVELS), ...tiles] : tiles);

    if (lake) drawLake(lake);
    else if (target) drawTarget(toScreen(view, target));
    drawPins();
  }

  /** A ring with a dot in it: white under water blue, so it shows on land and on water. */
  function drawTarget(p: Pt): void {
    for (const [stroke, width] of [[color.page, 7], [color.water, 3]] as const) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 14, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = color.water;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Fills and outlines the current path as the lake: ice blue with a water edge. */
  function paintLake(): void {
    ctx.fillStyle = color.ice;
    ctx.fill();
    ctx.strokeStyle = color.water;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function drawLake(l: Lake): void {
    const pts = ringToScreen(view, l.ring);
    ctx.lineJoin = 'round';
    if (pts.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
      paintLake();
    } else {
      const c = toScreen(view, l.center);
      ctx.beginPath();
      ctx.arc(c.x, c.y, 9, 0, Math.PI * 2);
      paintLake();
    }
  }

  // Pointer input. Each gesture starts from the view at its first touch,
  // so drag and pinch never drift.
  const pointers = new Map<number, Pt>();
  let gesture: {
    start: View; t0: number; anchor: LatLon; from: Pt; dist: number;
    moved: number; multi: boolean; touch: boolean;
  } | null = null;

  const local = (e: PointerEvent | WheelEvent): Pt => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function mid(): { p: Pt; dist: number } {
    const ps = [...pointers.values()];
    if (ps.length < 2) return { p: ps[0], dist: 0 };
    const [a, b] = ps;
    return { p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  function restartGesture(): void {
    if (pointers.size === 0) { gesture = null; return; }
    const m = mid();
    const prev = gesture;
    gesture = {
      start: view, t0: prev?.t0 ?? performance.now(), anchor: toLatLon(view, m.p), from: m.p, dist: m.dist,
      moved: prev?.moved ?? 0, multi: (prev?.multi ?? false) || pointers.size > 1, touch: prev?.touch ?? false,
    };
  }

  function onDown(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    if (pointers.size === 0) gesture = null;
    pointers.set(e.pointerId, local(e));
    restartGesture();
    if (gesture) gesture.touch = e.pointerType === 'touch';
    canvas.style.cursor = 'grabbing';
  }

  function onMove(e: PointerEvent): void {
    if (!pointers.has(e.pointerId) || !gesture) return;
    pointers.set(e.pointerId, local(e));
    const g = gesture;
    const m = mid();
    g.moved = Math.max(g.moved, Math.hypot(m.p.x - g.from.x, m.p.y - g.from.y));
    // Small jitter before a drag really starts should not move the map.
    if (!g.multi && g.moved <= (g.touch ? 10 : 5) && performance.now() - g.t0 < 600) return;
    let zoom = g.start.zoom;
    if (pointers.size >= 2 && g.dist > 0 && m.dist > 0) {
      zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, g.start.zoom + Math.log2(m.dist / g.dist)));
    }
    setViewState({ ...g.start, zoom, center: centerPlacing(g.start, g.anchor, m.p, zoom) });
  }

  function onUp(e: PointerEvent): void {
    if (!pointers.has(e.pointerId)) return;
    const p = local(e);
    pointers.delete(e.pointerId);
    const g = gesture;
    if (pointers.size === 0) {
      canvas.style.cursor = '';
      gesture = null;
      if (g && e.type === 'pointerup' && isTap(g.moved, performance.now() - g.t0, g.touch, g.multi)) {
        choose(p);
      }
    } else {
      restartGesture();
    }
  }

  /**
   * The wheel scrolls the page past a map that is part of it. A pinch on a trackpad, the wheel with Ctrl or
   * Cmd, and the + and - buttons zoom it. The map in its own window (mapScreen.ts) has no page to scroll,
   * and the map of the lake screen asks for the wheel (opts.wheel).
   */
  function wheelZooms(e: WheelEvent): boolean {
    return opts.wheel || e.ctrlKey || e.metaKey || canvas.closest('dialog') !== null;
  }

  function onWheel(e: WheelEvent): void {
    if (!wheelZooms(e)) return;
    e.preventDefault();
    const dz = wheelZoomDelta(e.deltaY, e.deltaMode, e.ctrlKey);
    if (dz !== 0) zoomBy(dz, local(e));
  }

  function onKey(e: KeyboardEvent): void {
    const step = 80;
    switch (e.key) {
      case 'ArrowLeft': setViewState(panBy(view, step, 0)); break;
      case 'ArrowRight': setViewState(panBy(view, -step, 0)); break;
      case 'ArrowUp': setViewState(panBy(view, 0, step)); break;
      case 'ArrowDown': setViewState(panBy(view, 0, -step)); break;
      case '+': case '=': zoomBy(1, center()); break;
      case '-': case '_': zoomBy(-1, center()); break;
      case 'Enter': case ' ': choose(center()); break;
      default: return;
    }
    e.preventDefault();
  }

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  pinLayer.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('keydown', onKey);

  const ro = new ResizeObserver(() => resize());
  ro.observe(el);
  resize();
  reach();
  redraw();

  return {
    setView(c, z) {
      // The box can have a new size that the observer has not reported yet.
      if (el.clientWidth && el.clientHeight) view = { ...view, width: el.clientWidth, height: el.clientHeight };
      target = c;
      // The outline fits in the part of the map above the credit.
      const strip = credit.offsetHeight;
      const whole = lake && lake.ring.length >= 3 ? fitPoints({ ...view, height: view.height - strip }, lake.ring, (opts.still ? 6 : LAKE_PAD), z) : null;
      setViewState(whole ? panBy({ ...whole, height: view.height }, 0, -strip / 2) : { ...view, center: c, zoom: z });
    },
    onPick(cb) {
      pickCb = cb;
    },
    onReach(cb) {
      reachCb = cb;
      cb(picks);
    },
    showPins(list, fit) {
      lit = null;
      pins = list.map((pin) => ({ pin, el: makePin(pin), w: 0, h: 0 }));
      pinLayer.replaceChildren(...pins.map((q) => q.el));
      measurePins();
      // The first measure can come before the fonts do.
      void document.fonts?.ready.then(() => {
        if (disposed) return;
        measurePins();
        redraw();
      });
      if (fit && list.length) setViewState(fitPoints(view, list.map((p) => p.at), FIT_PAD, FIT_ZOOM));
      redraw();
    },
    lightPin: light,
    showLake(l) {
      lake = l;
      redraw();
    },
    dispose() {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      if (glide) cancelAnimationFrame(glide);
      frame = glide = 0;
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('keydown', onKey);
      cache.dispose();
      canvas.remove();
      focusRing.remove();
      pinLayer.remove();
      credit.remove();
      controls?.remove();
      pickCb = null;
      reachCb = null;
    },
  };
}
