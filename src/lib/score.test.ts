import { describe, expect, it } from 'vitest';
import { dailyScore, densityCurve, percentileOf } from './score';

describe('dailyScore', () => {
  it('is 0 for unsolved runs and at least 1 for any solve', () => {
    expect(dailyScore({ status: 'lost', clicks: 4, timeMs: 1000 }, 3)).toBe(0);
    expect(dailyScore({ status: 'abandoned', clicks: 0, timeMs: 0 }, 3)).toBe(0);
    expect(dailyScore({ status: 'won', clicks: 400, timeMs: 3_600_000 }, 3)).toBeGreaterThanOrEqual(1);
  });

  it('rewards optimal and fast solves', () => {
    expect(dailyScore({ status: 'won', clicks: 3, timeMs: 0 }, 3)).toBe(100);
    expect(dailyScore({ status: 'won', clicks: 3, timeMs: 120_000 }, 3)).toBe(88);
    expect(dailyScore({ status: 'won', clicks: 6, timeMs: 120_000 }, 3)).toBe(50);
  });

  it('falls back to the run itself as par', () => {
    expect(dailyScore({ status: 'won', clicks: 5, timeMs: 0 }, null)).toBe(100);
  });
});

describe('densityCurve', () => {
  it('is flat zero without data and peaks at 1 near the mode', () => {
    expect(densityCurve([]).every((y) => y === 0)).toBe(true);
    const ys = densityCurve([60, 62, 64, 90]);
    expect(Math.max(...ys)).toBe(1);
    expect(ys.indexOf(1)).toBeGreaterThan(55);
    expect(ys.indexOf(1)).toBeLessThan(68);
  });

  it('stays smooth for a single identical score', () => {
    const ys = densityCurve([50, 50, 50]);
    expect(ys[50]).toBe(1);
    expect(ys[40]).toBeGreaterThan(0);
  });
});

describe('percentileOf', () => {
  it('counts strictly lower scores', () => {
    expect(percentileOf([10, 20, 30, 40], 30)).toBe(0.5);
    expect(percentileOf([], 30)).toBe(0);
  });
});
