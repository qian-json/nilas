// A network fetch for Open-Meteo with a hard request budget and a ledger, for growing the
// training set in batches. It sits behind the backtest's disk cache, so it is only called
// for URLs that are not saved yet: every call here is one request that leaves the machine.
// Open-Meteo's free tier allows 10,000 calls a day and 5,000 an hour, shared by every
// script on this machine (https://open-meteo.com/en/pricing).
import { appendFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { cacheFile } from '../backtest/weather';
import { USER_AGENT } from '../backtest/sources/http';
import type { FetchLike } from '../../src/core/weather';

export interface LedgerEntry {
  url: string;
  /** ISO time the request left. */
  at: string;
  status: number;
}

export interface BudgetOptions {
  /** Most requests this batch may send. 0 means none (offline). */
  maxNew: number;
  /** Network fetch; defaults to the global fetch with the backtest's User-Agent. */
  fetch?: FetchLike;
  /** Append one JSON line per request to this file. */
  ledger?: string;
  /** Smallest gap between two requests, ms. Refused calls do not wait. */
  gapMs?: number;
  clock?: () => Date;
  /** Called as each request leaves, with its number in this batch (from 1). */
  onSend?: (url: string, n: number) => void;
  sleep?: (ms: number) => Promise<void>;
}

export interface BudgetedFetch extends FetchLike {
  /** Requests sent, in order. */
  sent: LedgerEntry[];
  /** Calls refused because the budget was used up or a 429 stopped the batch. */
  refused: number;
  /** Set once Open-Meteo answered 429: no further request leaves in this batch. */
  rateLimited: boolean;
}

export class BudgetError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'BudgetError';
  }
}

const defaultFetch: FetchLike = (url, init) =>
  globalThis.fetch(url, { signal: init?.signal, headers: { 'User-Agent': USER_AGENT } });

/**
 * Sends at most `maxNew` requests, one at a time as the caller awaits them. A 429 reply
 * stops the batch at once: the reply goes back to the caller and every later call is
 * refused, so a rate limit is never retried into.
 */
export function budgetedFetch(opts: BudgetOptions): BudgetedFetch {
  const inner = opts.fetch ?? defaultFetch;
  const clock = opts.clock ?? (() => new Date());
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const gap = opts.gapMs ?? 0;
  let last = -Infinity; // when the previous request left, ms
  const fn = (async (url: string, init?: { signal?: AbortSignal }) => {
    if (fn.rateLimited) {
      fn.refused++;
      throw new BudgetError('stopped after a 429 reply');
    }
    if (fn.sent.length >= opts.maxNew) {
      fn.refused++;
      throw new BudgetError(`weather budget of ${opts.maxNew} requests used up`);
    }
    // Take the slot and the send time before any await, so calls made together cannot
    // both pass the budget check or share one gap.
    const entry: LedgerEntry = { url, at: '', status: 0 };
    fn.sent.push(entry);
    const n = fn.sent.length;
    const sendAt = Math.max(Date.now(), last + gap);
    last = sendAt;
    const wait = sendAt - Date.now();
    if (wait > 0) await sleep(wait);
    // A call that waited for its slot may find that an earlier call got a 429 meanwhile:
    // it gives the slot back and is refused, so nothing leaves after a 429.
    if (fn.rateLimited) {
      fn.sent.splice(fn.sent.indexOf(entry), 1);
      fn.refused++;
      throw new BudgetError('stopped after a 429 reply');
    }
    entry.at = clock().toISOString();
    opts.onSend?.(url, n);
    try {
      const res = await inner(url, init);
      entry.status = res.status;
      if (res.status === 429) fn.rateLimited = true;
      return res;
    } finally {
      // status 0: the request left but no reply came back (network error).
      if (opts.ledger) await appendFile(opts.ledger, JSON.stringify(entry) + '\n');
    }
  }) as BudgetedFetch;
  fn.sent = [];
  fn.refused = 0;
  fn.rateLimited = false;
  return fn;
}

export async function readLedger(file: string): Promise<LedgerEntry[]> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return [];
  }
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as LedgerEntry);
}

export interface LedgerCheck {
  requests: number;
  ok: number;
  /** URLs that were requested more than once with a 200 reply: a repeated fetch. */
  repeated: string[];
  /** URLs with a 200 reply whose file is missing from the cache. */
  notCached: string[];
}

/** Checks that no URL was fetched twice and every answered request is in the cache. */
export function checkLedger(entries: LedgerEntry[], cacheDir: string, exists: (f: string) => boolean = existsSync): LedgerCheck {
  const seen = new Map<string, number>();
  for (const e of entries) if (e.status === 200) seen.set(e.url, (seen.get(e.url) ?? 0) + 1);
  return {
    requests: entries.length,
    ok: [...seen.values()].reduce((a, b) => a + b, 0),
    repeated: [...seen].filter(([, n]) => n > 1).map(([u]) => u),
    notCached: [...seen.keys()].filter((u) => !exists(cacheFile(cacheDir, u))),
  };
}
