// Web Mercator math for a 256 px slippy map. No DOM here.
import type { LatLon } from '../../core/types';

export const TILE = 256;
export const MAX_LAT = 85.0511287798066;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 19; // the standard OSM tile layer stops here

export interface View {
  center: LatLon;
  zoom: number; // may be fractional
  width: number; // css px
  height: number;
}

export interface Pt { x: number; y: number }

export interface TileSpot {
  z: number;
  x: number; // wrapped into 0..2^z-1
  y: number;
  sx: number; // screen position and size, whole css px
  sy: number;
  size: number;
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export const worldSize = (zoom: number): number => TILE * 2 ** zoom;

export function wrapLon(lon: number): number {
  const w = ((((lon + 180) % 360) + 360) % 360) - 180;
  return w === -180 && lon > 0 ? 180 : w;
}

/** Lat/lon to world pixels at a zoom. x is not wrapped. */
export function project(p: LatLon, zoom: number): Pt {
  const size = worldSize(zoom);
  const lat = clamp(p.lat, -MAX_LAT, MAX_LAT) * (Math.PI / 180);
  return {
    x: ((p.lon + 180) / 360) * size,
    y: (0.5 - Math.log(Math.tan(Math.PI / 4 + lat / 2)) / (2 * Math.PI)) * size,
  };
}

/** World pixels back to lat/lon. lon is wrapped. */
export function unproject(pt: Pt, zoom: number): LatLon {
  const size = worldSize(zoom);
  const n = Math.PI - (2 * Math.PI * pt.y) / size;
  return {
    lat: (180 / Math.PI) * Math.atan(Math.sinh(n)),
    lon: wrapLon((pt.x / size) * 360 - 180),
  };
}

/** Pick the copy of world x that sits nearest the reference x. */
function nearestCopy(x: number, ref: number, size: number): number {
  return x - Math.round((x - ref) / size) * size;
}

export function toScreen(v: View, p: LatLon): Pt {
  const c = project(v.center, v.zoom);
  const q = project(p, v.zoom);
  const x = nearestCopy(q.x, c.x, worldSize(v.zoom));
  return { x: x - c.x + v.width / 2, y: q.y - c.y + v.height / 2 };
}

export function toLatLon(v: View, s: Pt): LatLon {
  const c = project(v.center, v.zoom);
  return unproject({ x: c.x + s.x - v.width / 2, y: c.y + s.y - v.height / 2 }, v.zoom);
}

/** Keep the zoom in range and the map from showing empty space above the poles. */
export function clampView(v: View): View {
  const zoom = clamp(v.zoom, MIN_ZOOM, MAX_ZOOM);
  const size = worldSize(zoom);
  const c = project({ lat: v.center.lat, lon: wrapLon(v.center.lon) }, zoom);
  const half = v.height / 2;
  const y = size <= v.height ? size / 2 : clamp(c.y, half, size - half);
  return { ...v, zoom, center: unproject({ x: c.x, y }, zoom) };
}

/** The center that puts lat/lon p at screen point s, at the given zoom. */
export function centerPlacing(v: View, p: LatLon, s: Pt, zoom: number): LatLon {
  const q = project(p, zoom);
  return unproject({ x: q.x - (s.x - v.width / 2), y: q.y - (s.y - v.height / 2) }, zoom);
}

/** Zoom to newZoom keeping the point under anchor still. */
export function zoomAround(v: View, anchor: Pt, newZoom: number): View {
  const zoom = clamp(newZoom, MIN_ZOOM, MAX_ZOOM);
  const p = toLatLon(v, anchor);
  return clampView({ ...v, zoom, center: centerPlacing(v, p, anchor, zoom) });
}

/** The view that shows every point, at least pad px from the edge and no closer than maxZoom. */
export function fitPoints(v: View, points: readonly LatLon[], pad: number, maxZoom: number): View {
  if (!points.length) return v;
  const at = points.map((p) => project(p, 0));
  // Longitudes are measured from the first point, so a group across the antimeridian stays together.
  const xs = at.map((p) => nearestCopy(p.x, at[0].x, TILE));
  const ys = at.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const room = (size: number, span: number) => Math.log2(Math.max(1, size - 2 * pad) / Math.max(span, 1e-9));
  const zoom = clamp(Math.min(room(v.width, x1 - x0), room(v.height, y1 - y0)), MIN_ZOOM, maxZoom);
  return clampView({ ...v, zoom, center: unproject({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, 0) });
}

/** Move the map by a screen offset (drag right moves the map right). */
export function panBy(v: View, dx: number, dy: number): View {
  const c = project(v.center, v.zoom);
  return clampView({ ...v, center: unproject({ x: c.x - dx, y: c.y - dy }, v.zoom) });
}

/** Tile zoom for a view zoom: nearest whole level, so tiles draw at 0.71x to 1.41x. */
export const tileZoom = (zoom: number): number => clamp(Math.round(zoom), 0, MAX_ZOOM);

/** Every tile that covers the view, nearest the center first. */
export function visibleTiles(v: View, levelsOut = 0): TileSpot[] {
  const z = Math.max(0, tileZoom(v.zoom) - levelsOut);
  const scale = 2 ** (v.zoom - z);
  const n = 2 ** z;
  const c = project(v.center, z);
  const left = c.x - v.width / 2 / scale;
  const top = c.y - v.height / 2 / scale;
  const right = c.x + v.width / 2 / scale;
  const bottom = c.y + v.height / 2 / scale;
  const x0 = Math.floor(left / TILE);
  const x1 = Math.ceil(right / TILE) - 1;
  const y0 = Math.max(0, Math.floor(top / TILE));
  const y1 = Math.min(n - 1, Math.ceil(bottom / TILE) - 1);
  const spots: TileSpot[] = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const sx = Math.round((tx * TILE - left) * scale);
      const sy = Math.round((ty * TILE - top) * scale);
      const ex = Math.round(((tx + 1) * TILE - left) * scale);
      spots.push({ z, x: ((tx % n) + n) % n, y: ty, sx, sy, size: ex - sx });
    }
  }
  const cx = v.width / 2, cy = v.height / 2;
  const d = (t: TileSpot) => (t.sx + t.size / 2 - cx) ** 2 + (t.sy + t.size / 2 - cy) ** 2;
  return spots.sort((a, b) => d(a) - d(b));
}

/** A ring in screen space, unwrapped so it never jumps across the antimeridian. */
export function ringToScreen(v: View, ring: LatLon[]): Pt[] {
  if (ring.length === 0) return [];
  const size = worldSize(v.zoom);
  const first = toScreen(v, ring[0]);
  const p0 = project(ring[0], v.zoom);
  const out: Pt[] = [first];
  let prevX = p0.x;
  for (let i = 1; i < ring.length; i++) {
    const q = project(ring[i], v.zoom);
    const x = nearestCopy(q.x, prevX, size);
    prevX = x;
    out.push({ x: first.x + (x - p0.x), y: first.y + (q.y - p0.y) });
  }
  return out;
}

/** A tap is a short press that barely moved, with one finger only. */
export function isTap(movedPx: number, ms: number, touch: boolean, multi: boolean): boolean {
  return !multi && movedPx <= (touch ? 10 : 5) && ms <= 600;
}

/** Normalize a wheel event to a zoom change. */
export function wheelZoomDelta(deltaY: number, deltaMode: number, ctrlKey: boolean): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  // Trackpad pinch arrives as ctrl+wheel with small deltas.
  const k = ctrlKey ? 0.01 : 0.002;
  return clamp(-px * k, -1, 1);
}

export function tileUrl(z: number, x: number, y: number): string {
  return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
}
