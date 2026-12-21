// Polite downloads of the measurement sources. Every reply is kept on disk under
// scripts/backtest/cache/sources/, so the sources are asked once and later runs are offline.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SOURCES_CACHE_DIR = fileURLToPath(new URL('../cache/sources/', import.meta.url));
export const USER_AGENT = 'nilas-backtest/0.1 (lake ice model check; one request at a time)';

export type TextFetch = (url: string, headers: Record<string, string>) => Promise<{ status: number; body: Uint8Array }>;

export interface Downloader {
  /** The reply body as text. Throws on a status other than 200. */
  text(url: string, opts?: { accept?: string; encoding?: 'utf-8' | 'latin1' }): Promise<string>;
  json<T = unknown>(url: string): Promise<T>;
  readonly fetched: number;
  readonly fromDisk: number;
}

export interface DownloaderOptions {
  dir?: string;
  /** Smallest gap between two network requests, ms. */
  gapMs?: number;
  offline?: boolean;
  fetch?: TextFetch;
  onFetch?: (url: string) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const defaultFetch: TextFetch = async (url, headers) => {
  const res = await globalThis.fetch(url, { headers, redirect: 'follow' });
  return { status: res.status, body: new Uint8Array(await res.arrayBuffer()) };
};

export function downloader(opts: DownloaderOptions = {}): Downloader {
  const dir = opts.dir ?? SOURCES_CACHE_DIR;
  const gap = opts.gapMs ?? 1500;
  const fetchFn = opts.fetch ?? defaultFetch;
  let last = 0;
  let fetched = 0;
  let fromDisk = 0;

  async function raw(url: string, accept: string): Promise<Uint8Array> {
    const file = join(dir, `${createHash('sha1').update(`${accept} ${url}`).digest('hex')}.bin`);
    try {
      const b = await readFile(file);
      fromDisk++;
      return new Uint8Array(b);
    } catch {
      // not on disk yet
    }
    if (opts.offline) throw new Error(`offline and not on disk: ${url}`);
    const wait = last + gap - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    opts.onFetch?.(url);
    const res = await fetchFn(url, { 'User-Agent': USER_AGENT, Accept: accept });
    fetched++;
    if (res.status !== 200) throw new Error(`HTTP ${res.status} for ${url}`);
    await mkdir(dir, { recursive: true });
    await writeFile(file, res.body);
    await writeFile(`${file}.url`, `${url}\n${new Date().toISOString()}\n`);
    return res.body;
  }

  return {
    async text(url, o = {}) {
      const body = await raw(url, o.accept ?? '*/*');
      return new TextDecoder(o.encoding ?? 'utf-8').decode(body);
    },
    async json<T>(url: string) {
      const body = await raw(url, 'application/json');
      return JSON.parse(new TextDecoder('utf-8').decode(body)) as T;
    },
    get fetched() {
      return fetched;
    },
    get fromDisk() {
      return fromDisk;
    },
  };
}
