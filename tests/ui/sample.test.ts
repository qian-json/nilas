import { expect, test } from 'vitest';
import { SAMPLE_LABEL, SAMPLE_LAKE, SAMPLE_STORY, SAMPLE_TODAY } from '../../src/app/ui/sample';

test('labeled as sample', () => {
  expect(SAMPLE_LABEL).toBe('Sample');
  expect(SAMPLE_LAKE.id.startsWith('sample:')).toBe(true);
});

test('days run in order, one per day, with sane bands', () => {
  const { days } = SAMPLE_STORY;
  expect(days.length).toBeGreaterThan(30);
  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    if (i > 0) expect(Date.parse(d.date) - Date.parse(days[i - 1].date)).toBe(86_400_000);
    expect(d.ice.low).toBeLessThanOrEqual(d.ice.mid);
    expect(d.ice.mid).toBeLessThanOrEqual(d.ice.high);
    expect(d.forecast).toBe(d.date > SAMPLE_TODAY);
    if (!d.frozen) expect(d.ice.high).toBe(0);
  }
});

test('today is in the story and the verdict is a real one', () => {
  expect(SAMPLE_STORY.today?.date).toBe(SAMPLE_TODAY);
  expect(['open-water', 'not-yet', 'maybe-drill']).toContain(SAMPLE_STORY.verdict);
  expect(SAMPLE_STORY.today!.frozen).toBe(true);
});

test('lake outline is closed-ish around the center', () => {
  expect(SAMPLE_LAKE.ring.length).toBeGreaterThan(8);
  for (const p of SAMPLE_LAKE.ring) {
    expect(Math.abs(p.lat - SAMPLE_LAKE.center.lat)).toBeLessThan(0.1);
    expect(Math.abs(p.lon - SAMPLE_LAKE.center.lon)).toBeLessThan(0.1);
  }
});
