import { describe, expect, test, vi } from 'vitest';
import { classifyError, FORECAST_DAYS, loadLakeStory, NoLakeError, type StoryDeps } from '../../src/app/ui/flow';
import { SAMPLE_LAKE, SAMPLE_STORY } from '../../src/app/ui/sample';

function fakes(over: Partial<StoryDeps> = {}): StoryDeps {
  return {
    lakeAt: vi.fn(async () => SAMPLE_LAKE),
    seasonStart: vi.fn(() => '2025-10-01'),
    fetchWeather: vi.fn(async () => []),
    growIce: vi.fn(() => SAMPLE_STORY),
    ...over,
  };
}

describe('loadLakeStory', () => {
  test('lake, then weather at the lake center, then ice', async () => {
    const deps = fakes();
    const steps: string[] = [];
    const r = await loadLakeStory({ lat: 43.1, lon: -89.4 }, '2026-01-03', deps, { onStep: (s) => steps.push(s) });
    expect(steps).toEqual(['lake', 'weather', 'ice']);
    expect(deps.seasonStart).toHaveBeenCalledWith(SAMPLE_LAKE.center, '2026-01-03');
    expect(deps.fetchWeather).toHaveBeenCalledWith(SAMPLE_LAKE.center, '2025-10-01', '2026-01-10', undefined);
    expect(FORECAST_DAYS).toBe(7);
    expect(deps.growIce).toHaveBeenCalledWith([], SAMPLE_LAKE, '2026-01-03');
    expect(r).toEqual({ lake: SAMPLE_LAKE, story: SAMPLE_STORY });
  });

  test('no lake', async () => {
    const deps = fakes({ lakeAt: async () => null });
    await expect(loadLakeStory({ lat: 0, lon: 0 }, '2026-01-03', deps)).rejects.toBeInstanceOf(NoLakeError);
    expect(deps.fetchWeather).not.toHaveBeenCalled();
  });

  test('stops when aborted', async () => {
    const ctl = new AbortController();
    const deps = fakes({ lakeAt: async () => (ctl.abort(), SAMPLE_LAKE) });
    const err = await loadLakeStory({ lat: 0, lon: 0 }, '2026-01-03', deps, { signal: ctl.signal }).catch((e) => e);
    expect(classifyError(err)).toBe('aborted');
    expect(deps.fetchWeather).not.toHaveBeenCalled();
  });
});

test('classifyError', () => {
  expect(classifyError(new NoLakeError())).toBe('no-lake');
  expect(classifyError(new DOMException('x', 'AbortError'))).toBe('aborted');
  expect(classifyError(new TypeError('Failed to fetch'))).toBe('offline');
  expect(classifyError(Object.assign(new Error('x'), { kind: 'offline' }))).toBe('offline');
  expect(classifyError(Object.assign(new Error('x'), { kind: 'rate-limited' }))).toBe('busy');
  expect(classifyError(Object.assign(new Error('x'), { kind: 'aborted' }))).toBe('aborted');
  expect(classifyError(new Error('x'))).toBe('failed');
  expect(classifyError(null)).toBe('failed');
});
