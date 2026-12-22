// The live-check runner against a fake Open-Meteo: which rows are scored, that the
// scores come from the app's own story, the request etiquette, and that an offline
// replay gives the same scores as the live run.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import type { LakeRef } from '../../scripts/backtest/types';
import { appStory, planRows, runLiveCheck, scoresOf, storyOnDay, type CheckResult } from '../../scripts/live-check/check';
import type { Observation, ObservationFile } from '../../scripts/live-check/observations';
import { scoreIceOn, scoreThickness } from '../../scripts/live-check/score';
import { coreHash, gitStamp } from '../../scripts/live-check/stamp';
import { liveWeather, type HeaderFetch } from '../../scripts/live-check/weather';

const RUN = '2026-12-22';
const DAY_MS = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

const tmp = mkdtempSync(join(tmpdir(), 'nilas-live-check-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** Cold lakes (north of 50 N): +6 C until 15 Nov, then -12 C with 0.5 cm of snow a day. Others stay at +3 C. Lat 70 answers HTTP 500. */
function fakeOpenMeteo(): HeaderFetch & { calls: { url: string; ua: string | undefined; at: number }[] } {
  const calls: { url: string; ua: string | undefined; at: number }[] = [];
  const fn = (async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, ua: init?.headers?.['User-Agent'], at: Date.now() });
    const u = new URL(url);
    const lat = Number(u.searchParams.get('latitude'));
    if (lat === 70) return new Response(JSON.stringify({ error: true, reason: 'test failure' }), { status: 500 });
    let from: string;
    let to: string;
    if (u.hostname.startsWith('archive')) {
      from = u.searchParams.get('start_date')!;
      to = u.searchParams.get('end_date')!;
    } else {
      from = addDays(RUN, -Number(u.searchParams.get('past_days')));
      to = addDays(RUN, Number(u.searchParams.get('forecast_days')) - 1);
    }
    const time: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) time.push(d);
    const t = time.map((d) => (lat < 50 ? 3 : d < '2026-11-15' ? 6 : -12));
    const daily = {
      time,
      temperature_2m_mean: t,
      temperature_2m_min: t.map((x) => x - 3),
      temperature_2m_max: t.map((x) => x + 3),
      snowfall_sum: t.map((x) => (x < 0 ? 0.5 : 0)),
      snow_depth_mean: t.map(() => 0),
    };
    return new Response(JSON.stringify({ daily }), { status: 200 });
  }) as HeaderFetch & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

const lake = (id: string, lat: number, lon: number, extra: Partial<LakeRef> = {}): LakeRef => ({
  id,
  name: id.toUpperCase(),
  center: { lat, lon },
  depthClass: 'small',
  areaKm2: 2,
  region: 'Test',
  ...extra,
});

const A = lake('a', 61.5, 25.5);
const B = lake('b', 43.1, -89.4);
const C = lake('c', 70, 25);
const D = lake('d', 66.8, 23.9);

const obs = (l: LakeRef, kind: Observation['kind'], date: string, extra: Partial<Observation> = {}): Observation => ({
  id: `${l.id}:${kind}:${extra.event ?? ''}:${date}`,
  lake: l,
  kind,
  date,
  sourceName: 'Test agency',
  sourceUrl: `https://example.org/${l.id}/${date}`,
  retrieved: RUN,
  inWindow: date >= '2026-11-01' && date <= RUN,
  ...extra,
});

const FILE: ObservationFile = {
  season: '2026-27',
  retrieved: RUN,
  window: { from: '2026-11-01', to: RUN },
  counts: { rows: 0, inWindow: 0, scorable: 0, lakes: 0, sykeSites: 0, thickness: 0, iceOn: 0, open: 0, byRegion: {} },
  sources: [],
  observations: [
    // C first: its failed fetch must finish before the other lakes run, so the request count is settled.
    obs(C, 'thickness', '2026-12-10', { iceCm: 5 }),
    obs(A, 'ice-on', '2026-11-20', { event: 'whole-view-frozen' }),
    obs(A, 'ice-on', '2026-11-25', { event: 'permanently-frozen' }),
    obs(A, 'ice-on', '2026-12-01', { event: 'whole-view-frozen' }),
    obs(A, 'thickness', '2026-12-15', { iceCm: 12 }),
    obs(A, 'thickness', '2026-10-20', { iceCm: 0 }),
    obs(B, 'open', '2026-12-17'),
    obs(D, 'thickness', '2026-12-10', { iceCm: 20, unscored: 'river site, not a lake' }),
  ],
};

describe('planRows', () => {
  test('scores the first whole-view-frozen date and the in-window rows; reports the rest', () => {
    const plan = planRows(FILE, RUN);
    const status = (i: number) => plan.get(FILE.observations[i].id);
    expect(status(1)).toEqual({ status: 'scored' });
    expect(status(2)).toMatchObject({ status: 'reported', reason: expect.stringContaining('permanently-frozen') });
    expect(status(3)).toMatchObject({ status: 'reported', reason: expect.stringContaining('the first was 2026-11-20') });
    expect(status(4)).toEqual({ status: 'scored' });
    expect(status(5)).toMatchObject({ status: 'unscored', reason: 'outside the window 2026-11-01 to 2026-12-22' });
    expect(status(6)).toEqual({ status: 'scored' });
    expect(status(7)).toEqual({ status: 'unscored', reason: 'river site, not a lake' });
  });

  test('a first freeze-up outside the window leaves the later in-window one reported, not scored', () => {
    const file = {
      ...FILE,
      observations: [
        obs(A, 'ice-on', '2026-10-15', { event: 'whole-view-frozen' }),
        obs(A, 'ice-on', '2026-11-13', { event: 'whole-view-frozen' }),
      ],
    };
    const plan = planRows(file, RUN);
    expect(plan.get(file.observations[0].id)?.status).toBe('unscored');
    expect(plan.get(file.observations[1].id)?.status).toBe('reported');
  });

  test('rows after the run date are not scored', () => {
    expect(planRows(FILE, '2026-12-16').get(FILE.observations[6].id)).toMatchObject({ status: 'unscored' });
  });
});

describe('runLiveCheck', () => {
  const dir = join(tmp, 'cache', RUN);
  const fake = fakeOpenMeteo();
  let live: CheckResult;
  let stats: { hits: number; misses: number };

  test('live run: scores come from the app story, with every request polite and saved', async () => {
    const weather = liveWeather({ runDate: RUN, dir, fetch: fake, gapMs: 40, retryWaitMs: 1 });
    live = await runLiveCheck(FILE, { runDate: RUN, weather });
    stats = weather.stats();

    expect(live.counts).toEqual({ rows: 8, scored: 3, reported: 2, unscored: 2, error: 1, lakesRun: 3, lakesFailed: 1 });

    // Two requests per lake (archive and forecast) for A, B and C; none for the unscored lake D.
    expect(fake.calls).toHaveLength(6);
    expect(fake.calls.every((c) => c.ua?.startsWith('nilas-backtest'))).toBe(true);
    expect(fake.calls.some((c) => c.url.includes('latitude=66.8'))).toBe(false);
    for (let i = 1; i < fake.calls.length; i++) expect(fake.calls[i].at - fake.calls[i - 1].at).toBeGreaterThanOrEqual(35);
    expect(stats).toEqual({ hits: 0, misses: 6 });
    // The 500 replies are not saved, so 4 files.
    expect(readdirSync(dir).filter((f) => f.endsWith('.json'))).toHaveLength(4);
  });

  test('the lake is run over the app range: 1 September to 7 forecast nights after the run date', () => {
    const a = live.lakes.find((l) => l.lakeId === 'a')!;
    expect(a.weather).toEqual({ from: '2026-09-01', to: '2026-12-29', days: 120, forecastDays: 7 });
    expect(a.verdictOnRunDate).toBeDefined();
  });

  test('ice-on and thickness are scored against the same story the app shows', async () => {
    const weather = liveWeather({ runDate: RUN, dir, offline: true });
    const { story, weather: days } = await appStory(A, RUN, weather);
    const iceOn = live.rows.find((r) => r.id === FILE.observations[1].id)!;
    expect(iceOn.score).toEqual(scoreIceOn('2026-11-20', story.freezeUp));
    expect(story.freezeUp.early).not.toBeNull();

    const thick = live.rows.find((r) => r.id === FILE.observations[4].id)!;
    const appDay = story.days.find((d) => d.date === '2026-12-15')!;
    // Growing the season only up to that day plus the forecast nights gives the same band.
    expect(thick.onDay?.band).toEqual(appDay.ice);
    expect(storyOnDay(days, A, '2026-12-15').today?.ice).toEqual(appDay.ice);
    expect(thick.score).toEqual(scoreThickness('2026-12-15', 12, appDay.ice));
    expect(thick.verdictScore?.verdict).toBe(thick.onDay?.verdict);
    expect(thick.onDay?.forecastWeather).toBe(false);
  });

  test('each row keeps the reason the review held back drill and measure that day, and its cautions', async () => {
    const weather = liveWeather({ runDate: RUN, dir, offline: true });
    const { weather: days } = await appStory(A, RUN, weather);
    const rows = live.rows.filter((r) => r.lakeId === 'a' && r.onDay);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const s = storyOnDay(days, A, r.date);
      expect(r.onDay?.verdict).toBe(s.verdict);
      expect(r.onDay?.heldBack).toBe(s.heldBack?.reason);
      expect(r.onDay?.cautions ?? []).toEqual(s.cautions ?? []);
    }
    // At least one row of lake A is held back, so the test sees the field filled and not only absent.
    expect(rows.some((r) => r.onDay?.heldBack)).toBe(true);
  });

  test('a lake that stayed warm has no ice: the open check is a hit and the answer is open water', () => {
    const open = live.rows.find((r) => r.lakeId === 'b')!;
    expect(open.status).toBe('scored');
    expect(open.score).toMatchObject({ check: 'open', outcome: 'hit', estimatesWithIce: 0 });
    expect(open.verdictScore).toMatchObject({ verdict: 'open-water', outcome: 'match' });
  });

  test('a weather failure turns the lake rows into errors with the reason, never into hits', () => {
    const c = live.rows.find((r) => r.lakeId === 'c')!;
    expect(c.status).toBe('error');
    expect(c.reason).toMatch(/^model not run: /);
    expect(c.score).toBeUndefined();
    expect(live.lakes.find((l) => l.lakeId === 'c')?.error).toBeDefined();
  });

  test('summary counts only the scored rows', () => {
    expect(live.summary.iceOn.scored + live.summary.open.scored + live.summary.thickness.scored).toBe(3);
    expect(live.summary.verdict.scored).toBe(2);
  });

  test('offline replay of the saved replies gives the same scores with no network request', async () => {
    const before = fake.calls.length;
    const weather = liveWeather({ runDate: RUN, dir, offline: true, fetch: fake });
    const replay = await runLiveCheck(FILE, { runDate: RUN, weather });
    expect(fake.calls.length).toBe(before);
    expect(weather.stats().misses).toBe(0);
    // Lake C failed live and has nothing saved, so it fails again offline, with a different reason.
    const strip = (r: CheckResult) => ({
      ...r,
      lakes: r.lakes.filter((l) => l.lakeId !== 'c'),
      rows: r.rows.filter((x) => x.lakeId !== 'c'),
    });
    expect(scoresOf(strip(replay))).toBe(scoresOf(strip(live)));
    expect(replay.summary).toEqual(live.summary);
    expect(replay.counts).toEqual(live.counts);
  });

  test('offline with nothing saved: every lake that needs weather is an error', async () => {
    const weather = liveWeather({ runDate: RUN, dir: join(tmp, 'empty'), offline: true });
    const r = await runLiveCheck(FILE, { runDate: RUN, weather });
    expect(r.counts).toMatchObject({ scored: 0, error: 6, lakesFailed: 3 });
  });
});

describe('stamp', () => {
  test('the repo stamp has a full commit hash, a branch and a src/core hash', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const s = gitStamp(root);
    expect(s.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(s.branch.length).toBeGreaterThan(0);
    expect(s.coreHash).toMatch(/^[0-9a-f]{40}$/);
    expect(typeof s.dirty).toBe('boolean');
  });

  test('the src/core hash changes when a file changes and is stable otherwise', () => {
    const root = join(tmp, 'repo');
    mkdirSync(join(root, 'src', 'core', 'ice'), { recursive: true });
    writeFileSync(join(root, 'src', 'core', 'ice', 'a.ts'), 'export const a = 1;\n');
    writeFileSync(join(root, 'src', 'core', 'types.ts'), 'export {};\n');
    const h1 = coreHash(root);
    expect(coreHash(root)).toBe(h1);
    writeFileSync(join(root, 'src', 'core', 'ice', 'a.ts'), 'export const a = 2;\n');
    expect(coreHash(root)).not.toBe(h1);
  });
});
