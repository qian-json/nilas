// Small spherical geometry helpers for lake outlines.
import type { LatLon } from '../types';

const R_M = 6371008.8; // mean Earth radius
const RAD = Math.PI / 180;

/** Drops the repeated closing point if there is one. */
export function openRing(ring: LatLon[]): LatLon[] {
  if (ring.length > 1 && samePoint(ring[0], ring[ring.length - 1])) return ring.slice(0, -1);
  return ring;
}

export function samePoint(a: LatLon, b: LatLon): boolean {
  return a.lat === b.lat && a.lon === b.lon;
}

/** Area of a ring on the sphere, in km². Works for open or closed rings. */
export function ringAreaKm2(ring: LatLon[]): number {
  const pts = openRing(ring);
  const n = pts.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i + n - 1) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];
    sum += (next.lon - prev.lon) * RAD * Math.sin(cur.lat * RAD);
  }
  return Math.abs((sum * R_M * R_M) / 2) / 1e6;
}

/** Area of a lat/lon box on the sphere, in km². */
export function boxAreaKm2(minLat: number, minLon: number, maxLat: number, maxLon: number): number {
  const h = Math.abs(Math.sin(maxLat * RAD) - Math.sin(minLat * RAD));
  return (R_M * R_M * Math.abs(maxLon - minLon) * RAD * h) / 1e6;
}

/** Ray casting, lon as x and lat as y. */
export function pointInRing(p: LatLon, ring: LatLon[]): boolean {
  const pts = openRing(ring);
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if ((a.lat > p.lat) !== (b.lat > p.lat)) {
      const x = ((b.lon - a.lon) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lon;
      if (p.lon < x) inside = !inside;
    }
  }
  return inside;
}

/** Area-weighted centroid, on a local equirectangular projection. */
export function ringCentroid(ring: LatLon[]): LatLon {
  const pts = openRing(ring);
  if (pts.length === 0) return { lat: 0, lon: 0 };
  const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
  const k = Math.cos(lat0 * RAD);
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    const x0 = p.lon * k, y0 = p.lat, x1 = q.lon * k, y1 = q.lat;
    const cross = x0 * y1 - x1 * y0;
    a += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  if (Math.abs(a) < 1e-14) {
    const lon = pts.reduce((s, p) => s + p.lon, 0) / pts.length;
    return { lat: lat0, lon };
  }
  return { lat: cy / (3 * a), lon: cx / (3 * a) / k };
}

/**
 * Joins way pieces into rings by matching end points, the way multipolygon
 * relations are drawn. Pieces that never close are returned open.
 */
export function assembleRings(pieces: LatLon[][]): LatLon[][] {
  const left = pieces.filter((p) => p.length >= 2).map((p) => p.slice());
  const rings: LatLon[][] = [];
  while (left.length > 0) {
    let ring = left.shift()!;
    let grown = true;
    while (!samePoint(ring[0], ring[ring.length - 1]) && grown) {
      grown = false;
      const end = ring[ring.length - 1];
      for (let i = 0; i < left.length; i++) {
        const w = left[i];
        if (samePoint(w[0], end)) {
          ring = ring.concat(w.slice(1));
        } else if (samePoint(w[w.length - 1], end)) {
          ring = ring.concat(w.slice(0, -1).reverse());
        } else {
          continue;
        }
        left.splice(i, 1);
        grown = true;
        break;
      }
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

/** Keeps at most `max` points by even striding. */
export function thinRing(ring: LatLon[], max: number): LatLon[] {
  if (ring.length <= max) return ring;
  const step = ring.length / max;
  const out: LatLon[] = [];
  for (let i = 0; i < max; i++) out.push(ring[Math.floor(i * step)]);
  return out;
}
