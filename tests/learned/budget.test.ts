import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BudgetError, budgetedFetch, checkLedger, readLedger, type LedgerEntry } from '../../scripts/learn/budget';
import { cacheFile, diskCachedFetch } from '../../scripts/backtest/weather';

const ok = () => new Response('{"daily":{}}', { status: 200 });

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nilas-budget-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('budgetedFetch', () => {
  it('sends at most maxNew requests and refuses the rest without waiting', async () => {
    const urls: string[] = [];
    const waits: number[] = [];
    const net = budgetedFetch({
      maxNew: 2,
      gapMs: 2000,
      fetch: async (u) => (urls.push(u), ok()),
      sleep: async (ms) => void waits.push(ms),
    });
    await net('a');
    await net('b');
    await expect(net('c')).rejects.toBeInstanceOf(BudgetError);
    await expect(net('d')).rejects.toThrow(/budget of 2 requests used up/);
    expect(urls).toEqual(['a', 'b']);
    expect(net.sent.map((e) => e.url)).toEqual(['a', 'b']);
    expect(net.refused).toBe(2);
    // Only the second send waits for the gap; refused calls never wait.
    expect(waits.length).toBe(1);
    expect(waits[0]).toBeGreaterThan(1900);
  });

  it('calls made together cannot both take the last slot, and each waits its own gap', async () => {
    const urls: string[] = [];
    const waits: number[] = [];
    const net = budgetedFetch({
      maxNew: 2,
      gapMs: 2000,
      fetch: async (u) => (urls.push(u), ok()),
      sleep: async (ms) => void waits.push(ms),
    });
    const all = await Promise.allSettled([net('a'), net('b'), net('c')]);
    expect(all.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'rejected']);
    expect(urls).toEqual(['a', 'b']);
    expect(waits.length).toBe(1);
    expect(waits[0]).toBeGreaterThan(1900);
  });

  it('with a budget of 0 sends nothing', async () => {
    let calls = 0;
    const net = budgetedFetch({ maxNew: 0, fetch: async () => (calls++, ok()) });
    await expect(net('a')).rejects.toBeInstanceOf(BudgetError);
    expect(calls).toBe(0);
  });

  it('stops the batch after a 429 reply and never retries it', async () => {
    const urls: string[] = [];
    const net = budgetedFetch({
      maxNew: 10,
      fetch: async (u) => (urls.push(u), u === 'b' ? new Response('{}', { status: 429 }) : ok()),
    });
    await net('a');
    const res = await net('b');
    expect(res.status).toBe(429);
    expect(net.rateLimited).toBe(true);
    await expect(net('c')).rejects.toThrow(/429/);
    expect(urls).toEqual(['a', 'b']);
  });

  it('a call waiting for its gap is refused when an earlier call got a 429 meanwhile', async () => {
    const urls: string[] = [];
    let wake: () => void = () => {};
    const net = budgetedFetch({
      maxNew: 10,
      gapMs: 2000,
      fetch: async (u) => (urls.push(u), u === 'a' ? new Response('{}', { status: 429 }) : ok()),
      sleep: () => new Promise<void>((r) => (wake = r)),
    });
    const first = net('a');
    const second = net('b'); // takes the next slot and sleeps
    expect((await first).status).toBe(429);
    wake();
    await expect(second).rejects.toThrow(/429/);
    expect(urls).toEqual(['a']);
    expect(net.sent.map((e) => e.url)).toEqual(['a']);
    expect(net.refused).toBe(1);
  });

  it('writes one ledger line per request, also when the request fails', async () => {
    const ledger = join(dir, 'ledger.jsonl');
    const net = budgetedFetch({
      maxNew: 5,
      ledger,
      clock: () => new Date('2026-12-22T03:00:00Z'),
      fetch: async (u) => {
        if (u === 'down') throw new TypeError('network');
        return ok();
      },
    });
    await net('a');
    await expect(net('down')).rejects.toThrow('network');
    const lines = await readLedger(ledger);
    expect(lines).toEqual([
      { url: 'a', at: '2026-12-22T03:00:00.000Z', status: 200 },
      { url: 'down', at: '2026-12-22T03:00:00.000Z', status: 0 },
    ]);
  });

  it('behind the disk cache, is only called for URLs not saved yet', async () => {
    const sent: string[] = [];
    const net = budgetedFetch({ maxNew: 5, fetch: async (u) => (sent.push(u), ok()) });
    const cached = diskCachedFetch({ dir, fetch: net, gapMs: 0 });
    await cached('https://x.test/1');
    await cached('https://x.test/1');
    await cached('https://x.test/2');
    expect(sent).toEqual(['https://x.test/1', 'https://x.test/2']);
    expect(cached.hits).toBe(1);
  });
});

describe('checkLedger', () => {
  it('finds a URL answered twice and an answered URL missing from the cache', async () => {
    await writeFile(cacheFile(dir, 'u1'), '{}');
    await writeFile(cacheFile(dir, 'u2'), '{}');
    const entries: LedgerEntry[] = [
      { url: 'u1', at: 't', status: 200 },
      { url: 'u2', at: 't', status: 200 },
      { url: 'u2', at: 't', status: 200 },
      { url: 'u3', at: 't', status: 200 },
      { url: 'u4', at: 't', status: 429 },
    ];
    const c = checkLedger(entries, dir);
    expect(c.requests).toBe(5);
    expect(c.ok).toBe(4);
    expect(c.repeated).toEqual(['u2']);
    expect(c.notCached).toEqual(['u3']);
  });

  it('a 429 then a 200 for the same URL is not a repeat', () => {
    const c = checkLedger(
      [
        { url: 'u', at: 't', status: 429 },
        { url: 'u', at: 't', status: 200 },
      ],
      dir,
      () => true,
    );
    expect(c.repeated).toEqual([]);
  });

  it('a missing ledger reads as empty', async () => {
    expect(await readLedger(join(dir, 'none.jsonl'))).toEqual([]);
    expect(await readFile(join(dir, 'none.jsonl')).catch(() => 'absent')).toBe('absent');
  });
});
