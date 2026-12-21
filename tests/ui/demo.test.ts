import { expect, test } from 'vitest';
import { DEMO_LAKES, demoLakeFor, LANDING_LAKE } from '../../src/app/ui/demo';
import { landingNights, LANDING_MS } from '../../src/app/ui/home';
import { growIce } from '../../src/core/ice';
import { pointInRing } from '../../src/core/lake';
import type { DayWeather, LatLon } from '../../src/core/types';
import { decodeSnapshot, encodeSnapshot, loadSnapshot, MAX_RING_POINTS, SNAPSHOT_SLUGS, snapshotSlug, type Snapshot } from '../../src/data';

// Outlines from OpenStreetMap (Nominatim, polygon_threshold 0.0003), cut to
// 60 points, fetched 2026-12-21 by the same lookup the app uses. [lat, lon].
const OUTLINES: Record<string, [number, number][]> = {
  // Lake Mendota, osm:relation/3361036
  'Lake Mendota': [
    [43.0937, -89.4838], [43.0906, -89.4797], [43.0879, -89.4735], [43.0851, -89.4722], [43.0814, -89.4576],
    [43.0891, -89.4401], [43.0894, -89.4277], [43.0899, -89.4153], [43.086, -89.421], [43.0849, -89.4262],
    [43.0788, -89.4232], [43.0794, -89.4201], [43.0788, -89.4107], [43.0778, -89.3938], [43.0806, -89.386],
    [43.0862, -89.3786], [43.0942, -89.371], [43.0962, -89.3723], [43.096, -89.3695], [43.0997, -89.3704],
    [43.1033, -89.3678], [43.1046, -89.368], [43.1123, -89.3727], [43.113, -89.3806], [43.1178, -89.3816],
    [43.122, -89.3776], [43.1253, -89.3768], [43.1254, -89.3768], [43.1292, -89.3814], [43.1273, -89.3977],
    [43.1267, -89.3999], [43.1235, -89.4], [43.1246, -89.4031], [43.125, -89.4022], [43.1278, -89.4014],
    [43.1307, -89.4097], [43.133, -89.4093], [43.1379, -89.4096], [43.1393, -89.4089], [43.1445, -89.4076],
    [43.1461, -89.4062], [43.1489, -89.4076], [43.152, -89.4053], [43.151, -89.4095], [43.1465, -89.4106],
    [43.1462, -89.4115], [43.1464, -89.4145], [43.1458, -89.4175], [43.1452, -89.4197], [43.1425, -89.4239],
    [43.1404, -89.4248], [43.1337, -89.4321], [43.1313, -89.433], [43.1276, -89.4346], [43.114, -89.4497],
    [43.1099, -89.46], [43.108, -89.4692], [43.1086, -89.4703], [43.105, -89.4786], [43.1005, -89.4837],
  ],
  // Lake Bemidji, osm:way/57947531
  'Lake Bemidji': [
    [47.4725, -94.8789], [47.4713, -94.8786], [47.4703, -94.8777], [47.4665, -94.876], [47.4648, -94.8719],
    [47.4642, -94.8665], [47.4641, -94.8637], [47.4642, -94.8588], [47.4664, -94.8505], [47.4686, -94.849],
    [47.4707, -94.846], [47.478, -94.841], [47.4833, -94.8392], [47.4872, -94.8393], [47.492, -94.8345],
    [47.4931, -94.8355], [47.4956, -94.8342], [47.4967, -94.8335], [47.5001, -94.8294], [47.5042, -94.826],
    [47.5066, -94.8261], [47.5112, -94.8234], [47.5124, -94.821], [47.5156, -94.8185], [47.5232, -94.8167],
    [47.5275, -94.8182], [47.5298, -94.8202], [47.533, -94.8257], [47.5335, -94.8251], [47.5337, -94.8251],
    [47.533, -94.8258], [47.5345, -94.8291], [47.5368, -94.8361], [47.5386, -94.8361], [47.5411, -94.8411],
    [47.5423, -94.8477], [47.5424, -94.8549], [47.5396, -94.8688], [47.5373, -94.8724], [47.5351, -94.8737],
    [47.5288, -94.8705], [47.5278, -94.8704], [47.5298, -94.8731], [47.5296, -94.8731], [47.5276, -94.8713],
    [47.5211, -94.8692], [47.5178, -94.8709], [47.5165, -94.8704], [47.5149, -94.871], [47.5124, -94.8709],
    [47.5091, -94.8706], [47.5076, -94.8703], [47.5053, -94.8684], [47.4969, -94.8748], [47.495, -94.8735],
    [47.488, -94.873], [47.4859, -94.8715], [47.4841, -94.8685], [47.4804, -94.8747], [47.4781, -94.8764],
  ],
  // Frame Lake, osm:relation/1475713
  'Frame Lake': [
    [62.4507, -114.4011], [62.4499, -114.3998], [62.449, -114.4001], [62.4471, -114.3993],
    [62.4471, -114.3986], [62.4478, -114.3981], [62.4473, -114.3954], [62.4466, -114.3952],
    [62.446, -114.3962], [62.4458, -114.3957], [62.446, -114.3951], [62.4466, -114.395],
    [62.4476, -114.3931], [62.4477, -114.3936], [62.4485, -114.3933], [62.4504, -114.391],
    [62.4519, -114.3877], [62.4514, -114.3892], [62.453, -114.3877], [62.4535, -114.3888],
    [62.454, -114.3851], [62.454, -114.3847], [62.4536, -114.385], [62.4541, -114.3827], [62.4544, -114.379],
    [62.4554, -114.3773], [62.4563, -114.379], [62.4557, -114.3803], [62.4562, -114.3819],
    [62.4574, -114.3831], [62.4582, -114.3826], [62.4581, -114.3818], [62.4585, -114.3821],
    [62.459, -114.3831], [62.4589, -114.3851], [62.4599, -114.3833], [62.4614, -114.3822],
    [62.4622, -114.3867], [62.461, -114.3912], [62.4611, -114.3934], [62.4604, -114.3939],
    [62.4598, -114.3931], [62.4589, -114.394], [62.4585, -114.3956], [62.4574, -114.3954],
    [62.4568, -114.3969], [62.4558, -114.3969], [62.455, -114.3951], [62.4544, -114.3918],
    [62.454, -114.3924], [62.4542, -114.3943], [62.4533, -114.3941], [62.453, -114.3948],
    [62.4533, -114.3966], [62.4536, -114.3963], [62.4544, -114.3971], [62.4541, -114.3988],
    [62.4531, -114.3994], [62.4524, -114.3993], [62.4519, -114.4009],
  ],
};

/** Metres from p to the nearest edge of ring (flat-earth, fine at lake scale). */
function shoreMetres(p: LatLon, ring: LatLon[]): number {
  const kx = 111_320 * Math.cos((p.lat * Math.PI) / 180);
  const ky = 110_540;
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const ax = (a.lon - p.lon) * kx;
    const ay = (a.lat - p.lat) * ky;
    const dx = (b.lon - a.lon) * kx;
    const dy = (b.lat - a.lat) * ky;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

test('three demo lakes with distinct names, Lake Mendota kept', () => {
  expect(DEMO_LAKES).toHaveLength(3);
  expect(new Set(DEMO_LAKES.map((d) => d.name)).size).toBe(3);
  expect(DEMO_LAKES[0]).toEqual({ name: 'Lake Mendota', where: 'WI', at: { lat: 43.105, lon: -89.42 }, lakeId: 'osm:relation/3361036' });
});

test('each demo point is on the water, at least 200 m from shore', () => {
  for (const d of DEMO_LAKES) {
    const outline = OUTLINES[d.name];
    expect(outline, d.name).toBeDefined();
    const ring = outline.map(([lat, lon]) => ({ lat, lon }));
    expect(pointInRing(d.at, ring), d.name).toBe(true);
    expect(shoreMetres(d.at, ring), d.name).toBeGreaterThan(200);
  }
});

test('labels are short region codes and never say safe', () => {
  for (const d of DEMO_LAKES) {
    expect(d.where).toMatch(/^[A-Z]{2}$/);
    expect(`${d.name} ${d.where}`.toLowerCase()).not.toContain('safe');
    expect(d.at.lat).toBeGreaterThan(40);
  }
});

const DAY_MS = 86_400_000;
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

test('demoLakeFor: by the demo point or by the lake id, nothing else', () => {
  const frame = DEMO_LAKES[2];
  expect(demoLakeFor(frame.at)).toBe(frame);
  expect(demoLakeFor({ lat: frame.at.lat + 0.00005, lon: frame.at.lon }, null)).toBe(frame);
  expect(demoLakeFor({ lat: 62.455, lon: -114.385 }, frame.lakeId)).toBe(frame);
  expect(demoLakeFor({ lat: 62.455, lon: -114.385 }, 'osm:way/1')).toBeNull();
  expect(demoLakeFor({ lat: 62.455, lon: -114.385 })).toBeNull();
  expect(demoLakeFor(null, null)).toBeNull();
});

test('every demo lake has a saved file', () => {
  expect([...SNAPSHOT_SLUGS].sort()).toEqual(DEMO_LAKES.map((d) => snapshotSlug(d.name)).sort());
  expect(snapshotSlug('Lake Mendota')).toBe('lake-mendota');
});

for (const d of DEMO_LAKES) {
  test(`saved copy of ${d.name}: dated, small outline around the point, one weather row a day`, async () => {
    const snap = await loadSnapshot(d.name);
    expect(snap).not.toBeNull();
    const s = snap!;
    expect(s.name).toBe(d.name);
    expect(s.at).toEqual(d.at);
    expect(s.savedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(s.lake.id).toBe(d.lakeId);
    expect(s.lake.name).toBe(d.name);
    expect(s.lake.ring.length).toBeGreaterThan(10);
    expect(s.lake.ring.length).toBeLessThanOrEqual(MAX_RING_POINTS);
    expect(pointInRing(d.at, s.lake.ring)).toBe(true);
    expect(s.lake.areaKm2).toBeGreaterThan(0);

    const w = s.weather;
    expect(w[0].date.slice(5)).toBe('09-01');
    for (let i = 0; i < w.length; i++) {
      expect(w[i].date).toBe(plusDays(w[0].date, i));
      for (const k of ['tMean', 'tMin', 'tMax', 'snowfallCm'] as const) expect(Number.isFinite(w[i][k])).toBe(true);
      expect(w[i].tMin).toBeLessThanOrEqual(w[i].tMax);
      // Archive before the day it was saved; the forecast from that day on.
      expect(w[i].source).toBe(w[i].date < s.savedOn ? 'archive' : 'forecast');
    }
    // Through the saved day plus the forecast week the app asks for.
    expect(w[w.length - 1].date).toBe(plusDays(s.savedOn, 7));

    // The copy gives a full story as of the day it was saved.
    const story = growIce(w, s.lake, s.savedOn);
    expect(story.today?.date).toBe(s.savedOn);
  });
}

function fakeSnapshot(ringPoints: number): Snapshot {
  const ring = Array.from({ length: ringPoints }, (_, i) => {
    const a = (i / ringPoints) * 2 * Math.PI;
    return { lat: 45 + 0.01 * Math.sin(a), lon: -90 + 0.01 * Math.cos(a) };
  });
  const weather: DayWeather[] = Array.from({ length: 5 }, (_, i) => ({
    date: plusDays('2026-12-01', i),
    tMean: -5.04 - i,
    tMin: -9,
    tMax: -1,
    snowfallCm: i === 2 ? 1.234 : 0,
    snowDepthCm: i === 0 ? null : 3,
    source: i < 3 ? 'archive' : 'forecast',
  }));
  return {
    name: 'Test Lake',
    savedOn: '2026-12-04',
    at: { lat: 45, lon: -90 },
    lake: { id: 'osm:way/1', name: 'Test Lake', center: { lat: 45, lon: -90 }, ring, areaKm2: 3.14159, depthClass: 'small' },
    weather,
  };
}

test('encode and decode: thins the outline to 300 points, keeps every day and its source', () => {
  const s = fakeSnapshot(1000);
  const file = encodeSnapshot(s, '2026-12-04T12:00:00Z');
  expect(file.lake.ring).toHaveLength(MAX_RING_POINTS);
  expect(file.savedOn).toBe('2026-12-04');
  expect(file.weather.forecastFrom).toBe('2026-12-04');
  const back = decodeSnapshot(JSON.parse(JSON.stringify(file)));
  expect(back.lake.ring).toHaveLength(MAX_RING_POINTS);
  expect(back.weather.map((w) => w.source)).toEqual(s.weather.map((w) => w.source));
  expect(back.weather.map((w) => w.date)).toEqual(s.weather.map((w) => w.date));
  expect(back.weather[0].snowDepthCm).toBeNull();
  expect(back.weather[0].tMean).toBe(-5);
  expect(back.weather[2].snowfallCm).toBe(1.23);
  expect(encodeSnapshot(fakeSnapshot(40), 'x').lake.ring).toHaveLength(40);
});

test('encode refuses weather with a missing day; decode refuses another version', () => {
  const s = fakeSnapshot(40);
  expect(() => encodeSnapshot({ ...s, weather: [s.weather[0], s.weather[2]] }, 'x')).toThrow();
  expect(() => encodeSnapshot({ ...s, weather: [] }, 'x')).toThrow();
  const file = encodeSnapshot(s, 'x');
  expect(() => decodeSnapshot({ ...file, v: 2 })).toThrow();
});

test('landing: the decorative ice grows from the Frame Lake copy, night by night, as shares only', async () => {
  expect(LANDING_LAKE).toBe('Frame Lake');
  expect(LANDING_MS).toBeLessThanOrEqual(3500);
  const s = (await loadSnapshot(LANDING_LAKE))!;
  const nights = landingNights(growIce(s.weather, s.lake, s.savedOn));
  // Enough nights to see it grow, and few enough that each one shows for a visible moment.
  expect(nights.length).toBeGreaterThan(5);
  expect(LANDING_MS / nights.length).toBeGreaterThan(16);
  for (const f of nights) {
    expect(f).toBeGreaterThanOrEqual(0);
    expect(f).toBeLessThanOrEqual(1);
  }
  expect(Math.max(...nights)).toBe(1);
  expect(nights[nights.length - 1]).toBeGreaterThan(nights[0]);
  // It starts growing on the second frame: no blank run of open-water nights first.
  expect(nights[0]).toBe(0);
  expect(nights[1]).toBeGreaterThan(0);
  // About one night per 60 to 120 ms, as in notes/research/08-design-a.md.
  expect(LANDING_MS / nights.length).toBeGreaterThan(50);
  expect(LANDING_MS / nights.length).toBeLessThan(150);
});

test('landing: no ice by today gives no frames', () => {
  const s = fakeSnapshot(40);
  const warm = s.weather.map((w) => ({ ...w, tMean: 10, tMin: 5, tMax: 15 }));
  expect(landingNights(growIce(warm, s.lake, s.savedOn))).toEqual([]);
});
