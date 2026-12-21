// Two-level cache: a Map for this page, localStorage across visits when there is one.
import type { DayWeather } from '../types';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(i: number): string | null;
}

interface Entry { savedAt: number; days: DayWeather[] }

export const PREFIX = 'wx1:';

/** The browser's localStorage, or null in tests, workers and private modes that block it. */
export function defaultStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined') return null;
    const s = window.localStorage;
    const probe = `${PREFIX}probe`;
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export class WeatherCache {
  private mem = new Map<string, Entry>();
  constructor(private storage: StorageLike | null) {}

  get(key: string, now: number, ttlMs: number): DayWeather[] | null {
    let e = this.mem.get(key);
    if (!e && this.storage) {
      try {
        const raw = this.storage.getItem(PREFIX + key);
        if (raw) {
          const parsed = JSON.parse(raw) as Entry;
          if (typeof parsed?.savedAt === 'number' && Array.isArray(parsed.days)) {
            e = parsed;
            this.mem.set(key, e);
          }
        }
      } catch {
        // unreadable entry: treat as a miss
      }
    }
    if (!e) return null;
    if (now - e.savedAt > ttlMs) {
      this.delete(key);
      return null;
    }
    return e.days.map((d) => ({ ...d }));
  }

  set(key: string, days: DayWeather[], now: number): void {
    const e: Entry = { savedAt: now, days: days.map((d) => ({ ...d })) };
    this.mem.set(key, e);
    if (!this.storage) return;
    const raw = JSON.stringify(e);
    try {
      this.storage.setItem(PREFIX + key, raw);
    } catch {
      // probably full: drop our old entries and try once more
      this.clearStorage();
      try {
        this.storage.setItem(PREFIX + key, raw);
      } catch {
        // give up quietly, the memory copy still works
      }
    }
  }

  delete(key: string): void {
    this.mem.delete(key);
    try {
      this.storage?.removeItem(PREFIX + key);
    } catch {
      // ignore
    }
  }

  clear(): void {
    this.mem.clear();
    this.clearStorage();
  }

  private clearStorage(): void {
    const s = this.storage;
    if (!s) return;
    try {
      const keys: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k?.startsWith(PREFIX)) keys.push(k);
      }
      keys.forEach((k) => s.removeItem(k));
    } catch {
      // ignore
    }
  }
}
