// Fetch helpers: timeouts that respect the caller's signal, retries with
// backoff, and a hedged race. Every failure is a LakeError that says what
// went wrong (kind) and which service it was (service).
import { abortError, parseRetryAfter, serviceOf, withRetries, type Service } from './retry';

export { abortError } from './retry';
export type { Service } from './retry';

/**
 * What went wrong with a request.
 * - offline: the request never reached the service (no connection, DNS, CORS)
 * - timeout: no answer in time, or the lookup ran out of time overall
 * - rate-limited: HTTP 429
 * - http: any other non-2xx answer
 * - bad-response: an answer that cannot be read
 */
export type LakeErrorKind = 'offline' | 'timeout' | 'rate-limited' | 'http' | 'bad-response';

export interface LakeErrorInfo {
  kind?: LakeErrorKind;
  service?: Service;
  status?: number;
  /** From a 429 answer's Retry-After header. */
  retryAfterMs?: number;
}

export class LakeError extends Error {
  readonly kind: LakeErrorKind;
  readonly service?: Service;
  readonly status?: number;
  readonly retryAfterMs?: number;

  /** `message` is technical detail for logs; the UI picks its words from `kind` and `service`. */
  constructor(message: string, readonly cause?: unknown, info: LakeErrorInfo = {}) {
    super(message);
    this.name = 'LakeError';
    this.kind = info.kind ?? 'bad-response';
    this.service = info.service;
    this.status = info.status;
    this.retryAfterMs = info.retryAfterMs;
  }
}

export function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
}

/** Order used to pick the error that best explains several failures. */
const RANK: Record<LakeErrorKind, number> = { 'rate-limited': 0, timeout: 1, http: 2, 'bad-response': 3, offline: 4 };

/**
 * One LakeError for several failures. If every request failed to connect the
 * kind is 'offline'; otherwise the most telling failure wins: rate-limited,
 * then timeout, then http, then bad-response. Errors that are not LakeErrors
 * count as bad-response.
 */
export function mainError(errors: unknown[]): LakeError {
  const lake = errors.map((e) =>
    e instanceof LakeError ? e : new LakeError(e instanceof Error ? e.message : String(e), e),
  );
  if (lake.length === 0) return new LakeError('No request was made', undefined, { kind: 'bad-response' });
  if (lake.length === 1) return lake[0];
  const best = [...lake].sort((a, b) => RANK[a.kind] - RANK[b.kind])[0];
  return new LakeError(lake.map((e) => e.message).join('; '), errors, {
    kind: best.kind,
    service: best.service,
    status: best.status,
    retryAfterMs: best.retryAfterMs,
  });
}

/** A controller that aborts when `parent` does. Call `done()` to detach. */
function childController(parent?: AbortSignal): { ctl: AbortController; done: () => void } {
  const ctl = new AbortController();
  if (!parent) return { ctl, done: () => {} };
  if (parent.aborted) {
    ctl.abort(parent.reason);
    return { ctl, done: () => {} };
  }
  const on = () => ctl.abort(parent.reason);
  parent.addEventListener('abort', on, { once: true });
  return { ctl, done: () => parent.removeEventListener('abort', on) };
}

/** One request: fetch + JSON with a hard timeout. Throws AbortError only if `signal` aborted. */
async function fetchJsonOnce<T>(url: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw abortError();
  const host = new URL(url).host;
  const service = serviceOf(url);
  const { ctl, done } = childController(signal);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    if (!res.ok) {
      const rateLimited = res.status === 429;
      throw new LakeError(`HTTP ${res.status} from ${host}`, undefined, {
        kind: rateLimited ? 'rate-limited' : 'http',
        service,
        status: res.status,
        retryAfterMs: rateLimited ? parseRetryAfter(res.headers.get('Retry-After')) : undefined,
      });
    }
    const text = await res.text();
    try {
      return JSON.parse(text) as T;
    } catch (e) {
      throw new LakeError(`Bad JSON from ${host}`, e, { kind: 'bad-response', service, status: res.status });
    }
  } catch (e) {
    if (signal?.aborted) throw abortError();
    if (timedOut) throw new LakeError(`Timed out after ${timeoutMs} ms: ${host}`, e, { kind: 'timeout', service });
    if (e instanceof LakeError) throw e;
    throw new LakeError(`Network error: ${host}`, e, { kind: 'offline', service });
  } finally {
    clearTimeout(timer);
    done();
  }
}

export interface FetchOptions {
  /** false: one attempt only. Default true. */
  retry?: boolean;
  /** Retry after a timeout too. Default true. */
  retryTimeouts?: boolean;
}

/**
 * fetch + JSON with a hard timeout per attempt, retried on HTTP 429, 5xx and
 * timeouts (see retryPolicy). Throws AbortError only if `signal` aborted.
 */
export async function fetchJson<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
  opts: FetchOptions = {},
): Promise<T> {
  const once = () => fetchJsonOnce<T>(url, init, timeoutMs, signal);
  if (opts.retry === false) return once();
  return withRetries(once, signal, { retryTimeouts: opts.retryTimeouts });
}

/**
 * Spaces requests to one service: each request starts at least `gapMs` after
 * the one before it started, in the order `wait` was called. A caller whose
 * signal aborts leaves the queue without using a turn.
 */
export class Gate {
  private last = Number.NEGATIVE_INFINITY;
  private chain: Promise<void> = Promise.resolve();

  constructor(public gapMs: number) {}

  wait(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(abortError());
    const prior = this.chain;
    let release!: () => void;
    this.chain = new Promise<void>((r) => (release = r));
    return new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let done = false;
      const onAbort = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        void prior.then(release);
        reject(abortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      void prior.then(() => {
        if (done) return;
        timer = setTimeout(() => {
          if (done) return;
          done = true;
          signal?.removeEventListener('abort', onAbort);
          this.last = Date.now();
          release();
          resolve();
        }, Math.max(0, this.last + this.gapMs - Date.now()));
      });
    });
  }

  /** Forgets the last request. For tests. */
  reset(): void {
    this.last = Number.NEGATIVE_INFINITY;
    this.chain = Promise.resolve();
  }
}

/**
 * Nominatim's usage policy allows at most 1 request per second. Every
 * Nominatim request in this folder waits on this gate first.
 */
export const nominatimGate = new Gate(1100);

/** fetchJson, after waiting for a turn at `gate`. */
export async function gatedFetchJson<T>(
  gate: Gate,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
  opts: FetchOptions = {},
): Promise<T> {
  // Every attempt, retries included, waits for its own turn at the gate.
  const once = async () => {
    await gate.wait(signal);
    return fetchJsonOnce<T>(url, init, timeoutMs, signal);
  };
  if (opts.retry === false) return once();
  return withRetries(once, signal, { retryTimeouts: opts.retryTimeouts });
}

/**
 * Runs `tasks` in order, starting the next one when the previous fails or
 * after `hedgeMs` with no answer. The first success wins and the rest are
 * aborted.
 */
export function hedge<T>(
  tasks: ((signal: AbortSignal) => Promise<T>)[],
  hedgeMs: number,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const controllers: AbortController[] = [];
    const errors: unknown[] = [];
    let next = 0;
    let running = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      controllers.forEach((c) => c.abort());
      fn();
    };
    const onAbort = () => finish(() => reject(abortError()));
    signal?.addEventListener('abort', onAbort, { once: true });

    const launch = () => {
      if (settled || next >= tasks.length) return;
      clearTimeout(timer);
      const ctl = new AbortController();
      controllers.push(ctl);
      const task = tasks[next++];
      running++;
      if (next < tasks.length) timer = setTimeout(launch, hedgeMs);
      task(ctl.signal).then(
        (v) => finish(() => resolve(v)),
        (e) => {
          running--;
          errors.push(e);
          if (settled) return;
          if (next < tasks.length) launch();
          else if (running === 0) {
            finish(() => reject(errors.length === 1 ? errors[0] : mainError(errors)));
          }
        },
      );
    };
    launch();
  });
}
