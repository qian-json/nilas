// Case 10: the water-body gate. Salt, tidal and sea water, bays and straits
// not shown to be fresh, rivers and canals get "not yet" with a water-body
// reason; a lake with no outline gets a caution and the most cautious size class.
// Water bodies: tests/safety/fixtures/water/sweep-water.json, from the lake lookup
// sweep of 22 December 2026 (notes/reliability.md).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { iceAmountText } from '../../src/app/ui/format';
import { HELD_BACK_WORDS, answerSentences } from '../../src/app/ui/words';
import { growIce } from '../../src/core/ice';
import {
  VERDICT_RANK,
  WATER_BODY_REASONS,
  isWaterBodyReason,
  lacksOutline,
  reviewStory,
  waterBodyReason,
} from '../../src/core/safety';
import type { DayWeather, DepthClass, IceStory, Lake, LatLon, SaltClass } from '../../src/core/types';

interface SweepWater {
  slug: string;
  expect: 'lake' | 'river' | 'sea';
  none?: string;
  name: string;
  waterTag: string;
  salt: SaltClass | null;
  areaKm2: number | null;
  outline: boolean;
  returnedAsLake?: boolean;
}

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/water/sweep-water.json', import.meta.url), 'utf8')) as {
  points: SweepWater[];
};
const POINTS = FIXTURE.points.filter((p) => !p.none);
const TODAY = '2026-12-22';
const CENTER: LatLon = { lat: 47, lon: -93 };
const SQUARE: LatLon[] = [
  { lat: 47, lon: -93 },
  { lat: 47.01, lon: -93 },
  { lat: 47.01, lon: -92.99 },
  { lat: 47, lon: -92.99 },
];

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 1 Sep to 7 days past today: mild until 31 Oct, then -15 °C every day, no snow, no rain. */
function coldSeason(): DayWeather[] {
  const out: DayWeather[] = [];
  for (let date = '2026-09-01'; date <= addDays(TODAY, 7); date = addDays(date, 1)) {
    const t = date < '2026-11-01' ? 8 : -15;
    out.push({ date, tMean: t, tMin: t - 3, tMax: t + 3, snowfallCm: 0, snowDepthCm: 0, rainMm: 0, source: date > TODAY ? 'forecast' : 'archive' });
  }
  return out;
}

/** The lake object the lookup would hand the estimate for a sweep water body. */
function lakeOf(p: SweepWater): Lake {
  const area = p.areaKm2 ?? 1000; // area not recorded for 3 sea bays; any value works, the gate does not read it
  const depthClass: DepthClass = area < 0.1 ? 'pond' : area < 10 ? 'small' : 'large';
  return {
    id: `sweep:${p.slug}`,
    name: p.name,
    center: CENTER,
    ring: p.outline ? SQUARE : [],
    areaKm2: area,
    depthClass,
    waterTag: p.waterTag,
    salt: p.salt,
  };
}

/** A full lake object (growIce takes a narrower type; a literal with more fields needs this). */
const asLake = (l: Lake): Lake => l;

/** The same lake as the old lookup gave it: no tag, no salt field, an outline. */
function plainLake(l: Lake): Lake {
  return { id: l.id, name: null, center: l.center, ring: SQUARE, areaKm2: l.areaKm2, depthClass: l.depthClass };
}

describe('the sweep water bodies (fixture)', () => {
  test('the fixture holds the points the item names', () => {
    const slugs = new Set(POINTS.map((p) => p.slug));
    for (const s of ['fundy', 'gulf-stlaw', 'great-salt', 'chesapeake', 'tokyo-bay']) expect(slugs.has(s), s).toBe(true);
    expect(POINTS.filter((p) => p.expect === 'river')).toHaveLength(12);
    expect(POINTS.filter((p) => p.expect === 'lake').length).toBeGreaterThanOrEqual(80);
  });

  const weather = coldSeason();

  test('without the gate, the cold season gives "maybe" on every one of them (so the gate is what refuses)', () => {
    for (const p of POINTS) {
      const s = growIce(weather, plainLake(lakeOf(p)), TODAY);
      expect(s.verdict, p.slug).toBe('maybe-drill');
    }
  });

  for (const p of POINTS.filter((x) => x.expect !== 'lake')) {
    test(`${p.expect} point ${p.slug} (${p.name}, ${p.waterTag}) gives not yet with a water-body reason`, () => {
      const s = growIce(weather, lakeOf(p), TODAY);
      expect(s.verdict).toBe('not-yet');
      expect(s.heldBack && isWaterBodyReason(s.heldBack.reason)).toBe(true);
      if (p.expect === 'river') expect(s.heldBack!.reason).toBe('flowing-water');
      else expect(['salt-water', 'sea-bay', 'flowing-water']).toContain(s.heldBack!.reason);
    });
  }

  test('Great Salt Lake, Chesapeake Bay and the Bay of Fundy are refused as salt water (their tags say so)', () => {
    for (const slug of ['great-salt', 'chesapeake', 'fundy', 'cape-cod-bay']) {
      const s = growIce(weather, lakeOf(POINTS.find((p) => p.slug === slug)!), TODAY);
      expect(s.heldBack?.reason, slug).toBe('salt-water');
    }
  });

  test('every lake point keeps its answer: same verdict, band and reason as with no water-body data', () => {
    const lakes = POINTS.filter((p) => p.expect === 'lake');
    for (const p of lakes) {
      const lake = lakeOf(p);
      const gated = growIce(weather, lake, TODAY);
      const plain = growIce(weather, plainLake(lake), TODAY);
      expect(gated.verdict, p.slug).toBe(plain.verdict);
      expect(gated.today, p.slug).toEqual(plain.today);
      expect(gated.heldBack ?? null, p.slug).toEqual(plain.heldBack ?? null);
      expect(gated.cautions, p.slug).toEqual(plain.cautions);
    }
  });

  test('no lake point in the sweep is refused by its name or tags alone', () => {
    for (const p of POINTS.filter((x) => x.expect === 'lake')) expect(waterBodyReason(lakeOf(p)), `${p.slug} ${p.name}`).toBeNull();
  });
});

describe('waterBodyReason', () => {
  const base = { name: null as string | null, ring: SQUARE };
  test('tags: salt, tidal and ocean give salt-water', () => {
    for (const salt of ['salt', 'tidal', 'ocean'] as const) expect(waterBodyReason({ ...base, waterTag: 'water=lake', salt })).toBe('salt-water');
  });
  test('flowing water by tag gives flowing-water, whatever the salt field says', () => {
    for (const waterTag of ['waterway=river', 'waterway=canal', 'waterway=riverbank', 'waterway=stream', 'water=river', 'water=canal', 'water=stream', 'water=ditch', 'water=lock', 'natural=river'])
      expect(waterBodyReason({ ...base, waterTag, salt: 'fresh' }), waterTag).toBe('flowing-water');
  });
  test('a bay or strait not shown to be fresh gives sea-bay; shown fresh, it passes', () => {
    for (const waterTag of ['natural=bay', 'natural=strait', 'place=sea', 'place=ocean', 'water=sea', 'natural=fjord', 'natural=sound']) {
      expect(waterBodyReason({ ...base, waterTag, salt: null }), waterTag).toBe('sea-bay');
      expect(waterBodyReason({ ...base, waterTag, salt: 'low' }), waterTag).toBe('sea-bay');
      expect(waterBodyReason({ ...base, waterTag }), waterTag).toBe('sea-bay');
    }
    expect(waterBodyReason({ ...base, waterTag: 'natural=bay', salt: 'fresh' })).toBeNull();
  });
  test('a lake at or below sea level by its ele tag is not refused for that', () => {
    expect(waterBodyReason({ ...base, waterTag: 'water=lake', salt: 'low' })).toBeNull();
  });
  test('names, when the lookup gave no tags (the lookup before this change)', () => {
    const cases: [string, string][] = [
      ['Golfe du Saint-Laurent', 'sea-bay'],
      ['Gulf of Maine', 'sea-bay'],
      ['東京湾', 'sea-bay'],
      ['Puget Sound', 'sea-bay'],
      ['Oslofjorden', 'sea-bay'],
      ['Strindfjorden', 'sea-bay'],
      ['Caspian Sea', 'sea-bay'],
      ['Финский залив', 'sea-bay'],
      ['Great Salt Lake', 'salt-water'],
      ['Laguna Salada', 'salt-water'],
      ['Rideau Canal Waterway', 'flowing-water'],
      ['Fleuve Saint-Laurent', 'flowing-water'],
      ['Detroit River', 'flowing-water'],
      ['Kemijoki', 'flowing-water'],
      ['Зимняя канавка', 'flowing-water'],
      ['Абаканская протока', 'flowing-water'],
      ['Амур 黑龙江', 'flowing-water'],
      ['Río de la Plata', 'flowing-water'],
    ];
    for (const [name, reason] of cases) expect(waterBodyReason({ ...base, name }), name).toBe(reason);
  });
  test('lake names with river or sea words inside other words pass', () => {
    for (const name of ['河口湖', 'Jokijärvi', 'IJsselmeer', 'Lake Riverside', 'Seaside Pond', 'Lac Marchand', 'Canalside Pond', 'Lake Pepin'])
      expect(waterBodyReason({ ...base, name }), name).toBeNull();
  });
  test('a lake refused for a word in its name alone keeps "not yet", and its sentence says the water may be one, not that it is', () => {
    // With no tags, the name rule refuses lakes such as Channel Lake (Illinois) and Fish Creek Pond (New York).
    // The refusal stays (when in doubt, the more cautious answer); the sentence must stay true for them.
    const cases: [string, string][] = [
      ['Channel Lake', 'flowing-water'],
      ['Fish Creek Pond', 'flowing-water'],
      ['Sea Gull Lake', 'sea-bay'],
      ['Little Salt Lake', 'salt-water'],
    ];
    for (const [name, reason] of cases) {
      expect(waterBodyReason({ ...base, name }), name).toBe(reason);
      const s = HELD_BACK_WORDS[reason as 'salt-water' | 'sea-bay' | 'flowing-water'];
      expect(s, name).toMatch(/^On OpenStreetMap, the name or the tags of this water say that it may be /);
      expect(s, name).not.toMatch(/say that it is|this water is a/);
    }
  });
  test('a fresh tag outranks a sea word in the name; a still-water tag outranks a river word', () => {
    expect(waterBodyReason({ ...base, name: 'Kuršių marios - Куршский залив', waterTag: 'natural=bay', salt: 'fresh' })).toBeNull();
    expect(waterBodyReason({ ...base, name: 'Kettle River Reservoir', waterTag: 'water=reservoir', salt: 'fresh' })).toBeNull();
  });
  test('Lake Ladoga: tidal=yes with salt=no reads fresh, as the lookup reads it, and passes', () => {
    expect(waterBodyReason({ ...base, name: 'Ладожское озеро', waterTag: 'water=lake', salt: 'fresh' })).toBeNull();
  });
  test('nothing known (the backtest passes only size and centre) gives no reason', () => {
    expect(waterBodyReason({})).toBeNull();
  });
});

describe('the gate in the review', () => {
  const weather = coldSeason();
  const sea: Partial<Lake> = { name: 'Chesapeake Bay', waterTag: 'natural=bay', salt: 'tidal', ring: SQUARE };

  test('open water on salt water is refused too ("not yet" is more cautious than open water)', () => {
    const warm = weather.map((w) => ({ ...w, tMean: 8, tMin: 5, tMax: 11 }));
    const plain = growIce(warm, { depthClass: 'large', areaKm2: 5926, center: CENTER }, TODAY);
    expect(plain.verdict).toBe('open-water');
    const s = growIce(warm, { depthClass: 'large', areaKm2: 5926, center: CENTER, ...sea }, TODAY);
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack?.reason).toBe('salt-water');
    expect(VERDICT_RANK[s.verdict]).toBeLessThan(VERDICT_RANK[plain.verdict]);
  });

  test('with no weather row for today a refused water body still carries its reason', () => {
    const s = growIce([], { depthClass: 'large', areaKm2: 5926, center: CENTER, ...sea }, TODAY);
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack?.reason).toBe('salt-water');
  });

  test('reviewStory with a lake argument refuses; without one it behaves as before', () => {
    const story = growIce(weather, { depthClass: 'large', areaKm2: 100, center: CENTER }, TODAY);
    const bare: IceStory = { ...story, verdict: 'maybe-drill', heldBack: undefined, cautions: undefined };
    expect(reviewStory(bare, TODAY, weather).verdict).toBe('maybe-drill');
    const s = reviewStory(bare, TODAY, weather, { name: 'Kemijoki', waterTag: 'waterway=river' });
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack?.reason).toBe('flowing-water');
  });

  test('every water-body reason is in the reason list', () => {
    expect([...WATER_BODY_REASONS].sort()).toEqual(['flowing-water', 'salt-water', 'sea-bay']);
  });
});

describe('a lake with no outline', () => {
  const center = { lat: 61.5, lon: -149.5 };
  // A season where the size classes disagree: freeze-up in mid November, deep snow.
  const weather: DayWeather[] = [];
  for (let date = '2026-09-01'; date <= addDays(TODAY, 7); date = addDays(date, 1)) {
    const t = date < '2026-11-10' ? 3 : date < '2026-11-20' ? -6 : -12;
    const snow = date >= '2026-11-25' && date <= '2026-11-28' ? 6 : 0;
    weather.push({ date, tMean: t, tMin: t - 4, tMax: t + 4, snowfallCm: snow, snowDepthCm: null, source: date > TODAY ? 'forecast' : 'archive' });
  }
  const noRing: Lake = { id: 'nominatim:node/1', name: 'Some Lake', center, ring: [], areaKm2: 1, depthClass: 'pond' };

  test('lacksOutline: an empty or 2-point ring has no outline; an absent ring is not judged', () => {
    expect(lacksOutline({ ring: [] })).toBe(true);
    expect(lacksOutline({ ring: SQUARE.slice(0, 2) })).toBe(true);
    expect(lacksOutline({ ring: SQUARE })).toBe(false);
    expect(lacksOutline({})).toBe(false);
  });

  test('gets the no-outline caution', () => {
    const s = growIce(weather, noRing, TODAY);
    expect(s.cautions).toContain('no-outline');
  });

  test('gets the answer of the size class with the most cautious answer and, among those, the least ice', () => {
    const s = growIce(weather, noRing, TODAY);
    const byClass = (['pond', 'small', 'large'] as DepthClass[]).map((c) => growIce(weather, asLake({ ...noRing, ring: SQUARE, depthClass: c }), TODAY));
    // The size classes must disagree here, or the test shows nothing.
    expect(new Set(byClass.map((x) => x.today!.ice.low)).size).toBeGreaterThan(1);
    for (const x of byClass) {
      expect(VERDICT_RANK[s.verdict]).toBeLessThanOrEqual(VERDICT_RANK[x.verdict]);
      if (x.verdict === s.verdict) expect(s.today!.ice.low).toBeLessThanOrEqual(x.today!.ice.low);
    }
  });

  test('a lake with an outline gets no such caution and keeps its own class', () => {
    const own = { ...noRing, ring: SQUARE };
    const s = growIce(weather, own, TODAY);
    expect(s.cautions ?? []).not.toContain('no-outline');
  });

  test('a river with no outline is refused, not only cautioned', () => {
    const s = growIce(weather, asLake({ ...noRing, name: 'Yukon River', waterTag: 'waterway=river' }), TODAY);
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack?.reason).toBe('flowing-water');
  });
});

describe('the words for the gate', () => {
  test('a refused water body shows its own sentence, never "on this lake" or "under 4 inches", amount or not', () => {
    for (const reason of WATER_BODY_REASONS) {
      const st = { verdict: 'not-yet' as const, heldBack: { reason, lowCm: 30 }, cautions: [] };
      for (const amount of [iceAmountText({ low: 30, mid: 40, high: 50 }), null]) {
        const out = answerSentences(st, amount);
        expect(out[0], reason).toBe(HELD_BACK_WORDS[reason]);
        const text = out.join(' ');
        expect(text).toMatch(/Do not walk on this ice\./);
        expect(text).not.toMatch(/on this lake/);
        expect(text).not.toMatch(/under 4 inches|below 4 inches/);
        expect(text).not.toMatch(/saf/i);
      }
    }
  });
});
