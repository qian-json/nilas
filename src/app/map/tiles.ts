// In-memory tile cache. Fetches only what is on screen, a few at a time,
// and drops requests for tiles that scrolled away before they arrived.

import { quietTile } from './tone';

export type Loader<T> = (url: string, done: (img: T | null) => void) => () => void;

export interface TileCacheOptions<T> {
  url: (z: number, x: number, y: number) => string;
  load: Loader<T>;
  onReady: () => void;
  maxItems?: number;
  maxInFlight?: number;
  retryMs?: number;
  now?: () => number;
}

export const tileKey = (z: number, x: number, y: number): string => `${z}/${x}/${y}`;

export class TileCache<T> {
  private items = new Map<string, T>(); // insertion order is recency
  private inFlight = new Map<string, { abort: () => void }>();
  private failedAt = new Map<string, number>();
  private queue: { key: string; z: number; x: number; y: number }[] = [];
  private readonly o: Required<TileCacheOptions<T>>;

  constructor(opts: TileCacheOptions<T>) {
    this.o = { maxItems: 160, maxInFlight: 6, retryMs: 30_000, now: () => Date.now(), ...opts };
  }

  /** A cached tile, marked as recently used. */
  get(z: number, x: number, y: number): T | undefined {
    const key = tileKey(z, x, y);
    const img = this.items.get(key);
    if (img !== undefined) {
      this.items.delete(key);
      this.items.set(key, img);
    }
    return img;
  }

  /** A cached tile without touching recency, for fallbacks. */
  peek(z: number, x: number, y: number): T | undefined {
    return this.items.get(tileKey(z, x, y));
  }

  /** The tiles on screen now, most important first. Anything else in flight is cancelled. */
  want(tiles: { z: number; x: number; y: number }[]): void {
    const wanted = new Set<string>();
    this.queue = [];
    const t = this.o.now();
    for (const { z, x, y } of tiles) {
      const key = tileKey(z, x, y);
      if (wanted.has(key)) continue;
      wanted.add(key);
      if (this.items.has(key) || this.inFlight.has(key)) continue;
      const failed = this.failedAt.get(key);
      if (failed !== undefined && t - failed < this.o.retryMs) continue;
      this.queue.push({ key, z, x, y });
    }
    for (const [key, req] of this.inFlight) {
      if (!wanted.has(key)) {
        this.inFlight.delete(key);
        req.abort();
      }
    }
    this.pump();
  }

  get pending(): number {
    return this.inFlight.size + this.queue.length;
  }

  get size(): number {
    return this.items.size;
  }

  dispose(): void {
    for (const req of this.inFlight.values()) req.abort();
    this.inFlight.clear();
    this.queue = [];
    this.items.clear();
  }

  private pump(): void {
    while (this.inFlight.size < this.o.maxInFlight && this.queue.length > 0) {
      const { key, z, x, y } = this.queue.shift()!;
      const req = { abort: () => {} };
      this.inFlight.set(key, req);
      req.abort = this.o.load(this.o.url(z, x, y), (img) => {
        if (this.inFlight.get(key) !== req) return; // cancelled or already settled
        this.inFlight.delete(key);
        if (img === null) {
          this.failedAt.set(key, this.o.now());
        } else {
          this.failedAt.delete(key);
          this.items.set(key, img);
          this.evict();
        }
        this.pump();
        this.o.onReady();
      });
    }
  }

  private evict(): void {
    while (this.items.size > this.o.maxItems) {
      const oldest = this.items.keys().next().value as string;
      this.items.delete(oldest);
    }
  }
}

/** Browser loader: an image request, recoloured by tone.ts when it arrives, aborted by clearing its src. */
export const imageLoader: Loader<HTMLImageElement | HTMLCanvasElement> = (url, done) => {
  const img = new Image();
  img.crossOrigin = 'anonymous'; // the tile server allows it; without it the pixels cannot be read
  img.decoding = 'async';
  img.onload = () => done(quietTile(img));
  img.onerror = () => done(null);
  img.src = url;
  return () => {
    img.onload = img.onerror = null;
    img.src = '';
  };
};
