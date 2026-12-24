// Counts how many people use Nilas, in a small database (supabase/). A count is one word: no name, no lake,
// no place and no number that could tell two people apart. The address and the key are in .env.production;
// the key is public and can only add to a count. Without them, and on a developer's computer, nothing is sent.

/** first: this browser opens Nilas for the first time. visit: its first time today. lake: an answer shown. save: a lake saved. */
export type Counted = 'first' | 'visit' | 'lake' | 'save';

const SEEN_KEY = 'nilas.seen';
const URL_ = import.meta.env.VITE_COUNT_URL as string | undefined;
const KEY = import.meta.env.VITE_COUNT_KEY as string | undefined;

/** Whether this page counts. */
export const countsAt = (url: string | undefined, key: string | undefined, host: string): boolean =>
  !!url && !!key && !/^(localhost|127\.0\.0\.1|\[::1\]|)$/.test(host);

export const counting = countsAt(URL_, KEY, globalThis.location?.hostname ?? '');

/** The request for one count. */
export function countRequest(what: Counted, url: string, key: string): [string, RequestInit] {
  return [`${url.replace(/\/+$/, '')}/rest/v1/rpc/count_use`, {
    method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ what }),
    // It may finish after the page is closed, and it carries no cookies.
    keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer',
  }];
}

/** Counts one use. A lost count is no harm, so nothing waits for it and no error shows. */
export function count(what: Counted): void {
  if (counting) void fetch(...countRequest(what, URL_!, KEY!)).catch(() => {});
}

/** What a visit on this day counts as. seen: the day of the last visit, or null. */
export function visitCounts(seen: string | null, today: string): Counted[] {
  return seen === null ? ['first', 'visit'] : seen === today ? [] : ['visit'];
}

/** Counts the visit once a day. The only thing the browser keeps for it is the day. */
export function countVisit(today = new Date().toISOString().slice(0, 10)): void {
  if (!counting) return;
  try {
    const seen = localStorage.getItem(SEEN_KEY);
    localStorage.setItem(SEEN_KEY, today);
    for (const c of visitCounts(seen, today)) count(c);
  } catch {
    // No storage: every page load would count as a new person, so nothing is counted.
  }
}
