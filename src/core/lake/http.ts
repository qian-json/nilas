// Fetch helpers: timeouts that respect the caller's signal, and a hedged race.

export class LakeError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'LakeError';
  }
}

export function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

export function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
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

/** fetch + JSON with a hard timeout. Throws AbortError only if `signal` aborted. */
export async function fetchJson<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) throw abortError();
  const { ctl, done } = childController(signal);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    if (!res.ok) throw new LakeError(`HTTP ${res.status} from ${new URL(url).host}`);
    const text = await res.text();
    try {
      return JSON.parse(text) as T;
    } catch (e) {
      throw new LakeError(`Bad JSON from ${new URL(url).host}`, e);
    }
  } catch (e) {
    if (signal?.aborted) throw abortError();
    if (timedOut) throw new LakeError(`Timed out after ${timeoutMs} ms: ${new URL(url).host}`, e);
    throw e instanceof LakeError ? e : new LakeError(`Network error: ${new URL(url).host}`, e);
  } finally {
    clearTimeout(timer);
    done();
  }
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
            finish(() => reject(errors.length === 1 ? errors[0] : new LakeError(
              errors.map((x) => (x instanceof Error ? x.message : String(x))).join('; '),
              errors,
            )));
          }
        },
      );
    };
    launch();
  });
}
