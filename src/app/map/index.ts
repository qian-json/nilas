// A small slippy map on one canvas: OpenStreetMap raster tiles, drag, wheel
// and pinch zoom, tap to pick a point, and one lake outline on top.
import type { Lake, LatLon } from '../../core/types';
import {
  MAX_ZOOM, MIN_ZOOM, type Pt, type View,
  centerPlacing, clampView, isTap, panBy, ringToScreen, tileUrl, toLatLon, toScreen,
  visibleTiles, wheelZoomDelta, zoomAround,
} from './geo';
import { TileCache, imageLoader } from './tiles';
import './map.css';

export interface MapOptions {
  center: LatLon;
  zoom: number;
  /** Show the + and - buttons. Default true. */
  controls?: boolean;
}

export interface MapHandle {
  setView(c: LatLon, z: number): void;
  onPick(cb: (p: LatLon) => void): void;
  showLake(l: Lake | null): void;
  dispose(): void;
}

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
} as const;

/** A colour token from tokens.css, so the canvas and the page share one palette. */
const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** How the OpenStreetMap tiles are quieted: this much of their colour is taken out, then this much white laid over. */
export const TILE_QUIET = { grey: 0.4, white: 0.3 } as const;

export function createMap(el: HTMLElement, opts: MapOptions): MapHandle {
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';

  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', 'Map. Drag to move, scroll or pinch to zoom, tap a lake to choose it. Arrow keys move, plus and minus zoom, Enter picks the middle.');
  Object.assign(canvas.style, {
    position: 'absolute', inset: '0', width: '100%', height: '100%',
    touchAction: 'none', cursor: 'grab', outline: 'none', display: 'block',
  });
  canvas.className = MAP_CLASSES.canvas;
  el.appendChild(canvas);
  // A separate element draws the keyboard focus ring, inside the map edge.
  const focusRing = document.createElement('div');
  focusRing.className = MAP_CLASSES.focusRing;
  focusRing.setAttribute('aria-hidden', 'true');
  el.appendChild(focusRing);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const color = { land: token('--c-frost'), ice: token('--c-ice'), water: token('--c-water'), page: token('--c-page') };

  const credit = document.createElement('div');
  credit.className = MAP_CLASSES.credit;
  credit.innerHTML = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
  el.appendChild(credit);

  let controls: HTMLDivElement | null = null;
  if (opts.controls !== false) {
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
  let frame = 0;
  let disposed = false;

  const cache = new TileCache<HTMLImageElement>({ url: tileUrl, load: imageLoader, onReady: () => redraw(), maxItems: 200 });

  function redraw(): void {
    if (!frame && !disposed) frame = requestAnimationFrame(draw);
  }

  function center(): Pt {
    return { x: view.width / 2, y: view.height / 2 };
  }

  function setViewState(v: View): void {
    view = clampView(v);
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
      ctx.drawImage(img, (x % f) * sub, (y % f) * sub, sub, sub, sx, sy, size, size);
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
    for (const t of tiles) {
      const img = cache.get(t.z, t.x, t.y);
      if (img) ctx.drawImage(img, t.sx, t.sy, t.size, t.size);
      else drawFallback(t.z, t.x, t.y, t.sx, t.sy, t.size);
    }
    cache.want(tiles);
    quiet();

    if (lake) drawLake(lake);
  }

  /** Fills and outlines the current path as the lake: ice blue with a water edge. */
  function paintLake(): void {
    ctx.fillStyle = color.ice;
    ctx.fill();
    ctx.strokeStyle = color.water;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  /** Takes some colour out of the tiles and lightens them, so the lake is the strongest thing on the map. */
  function quiet(): void {
    ctx.save();
    ctx.fillStyle = color.page;
    ctx.globalCompositeOperation = 'saturation'; // white has no saturation, so this greys what is under it
    ctx.globalAlpha = TILE_QUIET.grey;
    ctx.fillRect(0, 0, view.width, view.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = TILE_QUIET.white;
    ctx.fillRect(0, 0, view.width, view.height);
    ctx.restore();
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
      canvas.style.cursor = 'grab';
      gesture = null;
      if (g && e.type === 'pointerup' && isTap(g.moved, performance.now() - g.t0, g.touch, g.multi)) {
        pickCb?.(toLatLon(view, p));
      }
    } else {
      restartGesture();
    }
  }

  function onWheel(e: WheelEvent): void {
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
      case 'Enter': case ' ': pickCb?.(view.center); break;
      default: return;
    }
    e.preventDefault();
  }

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('keydown', onKey);

  const ro = new ResizeObserver(() => resize());
  ro.observe(el);
  resize();
  redraw();

  return {
    setView(c, z) {
      setViewState({ ...view, center: c, zoom: z });
    },
    onPick(cb) {
      pickCb = cb;
    },
    showLake(l) {
      lake = l;
      redraw();
    },
    dispose() {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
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
      credit.remove();
      controls?.remove();
      pickCb = null;
    },
  };
}
