// The visit counter: what it sends, when it sends nothing, and that the database takes the same words.
import { describe, expect, test } from 'vitest';
import { countRequest, countsAt, visitCounts } from '../../src/app/count';
import { readRepo } from './css';

describe('the visit counter', () => {
  test('nothing is counted without an address and a key, or on a developer\'s computer', () => {
    expect(countsAt('https://x.supabase.co', 'k', 'someone.github.io')).toBe(true);
    for (const [url, key, host] of [[undefined, 'k', 'a.io'], ['https://x', undefined, 'a.io'], ['', '', 'a.io'], ['https://x', 'k', 'localhost'], ['https://x', 'k', '127.0.0.1'], ['https://x', 'k', '[::1]'], ['https://x', 'k', '']] as const) {
      expect(countsAt(url, key, host), `${url} ${key} ${host}`).toBe(false);
    }
  });

  test('a browser counts as new once and as a visit once a day', () => {
    expect(visitCounts(null, '2026-12-24')).toEqual(['first', 'visit']);
    expect(visitCounts('2026-12-24', '2026-12-24')).toEqual([]);
    expect(visitCounts('2026-12-23', '2026-12-24')).toEqual(['visit']);
  });

  test('a count is one word, with no cookie and no page address', () => {
    const [url, init] = countRequest('lake', 'https://x.supabase.co/', 'sb_publishable_x');
    expect(url).toBe('https://x.supabase.co/rest/v1/rpc/count_use');
    expect(init.body).toBe('{"what":"lake"}');
    expect(init.headers).toEqual({ apikey: 'sb_publishable_x', 'Content-Type': 'application/json' });
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer' });
  });

  test('the database takes these four words, and the public key can only add', () => {
    const sql = readRepo('supabase/migrations/20261224000000_counts.sql');
    expect(sql).toContain("check (what in ('first', 'visit', 'lake', 'save'))");
    expect(sql).toContain('enable row level security');
    expect(sql).toContain('revoke all on table public.use_counts from anon, authenticated;');
    expect(sql.match(/^grant .*$/gm)).toEqual(['grant execute on function public.count_use(text) to anon;']);
  });
});
