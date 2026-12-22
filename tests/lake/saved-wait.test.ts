// A saved demo file that never finishes loading (a hung network before the
// file was fetched) must not hang the lake lookup or the lake screen:
// loadSnapshot gives null after savedWait.ms, and lakeAt goes on to the
// live lookup.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LakeError, clearLakeCache, lakeAt, savedLakes } from '../../src/core/lake';
import { retryPolicy } from '../../src/core/lake/retry';
import { nominatimGate } from '../../src/core/lake/http';
import { SNAPSHOT_FILES, loadSnapshot, savedCopyAt, savedWait } from '../../src/data';

/** Inside the saved Frame Lake outline (the demo point). */
const FRAME = { lat: 62.4574, lon: -114.3895 };
const realLoader = SNAPSHOT_FILES['frame-lake'];
const WAIT = savedWait.ms;
const GAP = nominatimGate.gapMs;

beforeEach(() => {
  clearLakeCache();
  savedLakes.use = true;
  savedWait.ms = 50;
  retryPolicy.retries = 0;
  nominatimGate.reset();
  nominatimGate.gapMs = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  SNAPSHOT_FILES['frame-lake'] = realLoader;
  savedWait.ms = WAIT;
  retryPolicy.retries = 2;
  nominatimGate.gapMs = GAP;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a saved file that never loads', () => {
  test('savedCopyAt gives null, so the weather client keeps its usual limits', async () => {
    SNAPSHOT_FILES['frame-lake'] = () => new Promise(() => {});
    expect(await savedCopyAt(FRAME)).toBeNull();
  });

  test('lakeAt does not hang: it goes on to the live lookup', async () => {
    SNAPSHOT_FILES['frame-lake'] = () => new Promise(() => {});
    const fetchFn = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchFn);
    const e = await lakeAt(FRAME).then(() => null, (err: unknown) => err);
    expect(e).toBeInstanceOf(LakeError);
    expect(fetchFn).toHaveBeenCalled();
  });

  // Last: it leaves the real file loaded, which the tests above must not see.
  test('loadSnapshot gives null after savedWait.ms, and the next call asks again', async () => {
    const hang = vi.fn(() => new Promise<{ default: unknown }>(() => {}));
    SNAPSHOT_FILES['frame-lake'] = hang;
    const t0 = Date.now();
    expect(await loadSnapshot('Frame Lake')).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1000);
    SNAPSHOT_FILES['frame-lake'] = realLoader;
    const copy = await loadSnapshot('Frame Lake');
    expect(copy?.lake.id).toBe('osm:relation/1475713');
    expect(hang).toHaveBeenCalledTimes(1);
  });
});
