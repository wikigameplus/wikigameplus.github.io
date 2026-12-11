import { describe, expect, it } from 'vitest';
import { densityCurve, findPenalty, percentileOf, predictedScores, scoreRun, type RunInput } from './score';

const run = (over: Partial<RunInput> = {}): RunInput => ({
  status: 'won',
  clicks: 3,
  timeMs: 0,
  accuracy: 100,
  findPages: 0,
  ...over,
});

describe('scoreRun', () => {
  it('is 0 for unsolved runs and at least 1 for any solve', () => {
    expect(scoreRun(run({ status: 'lost' }), 3).total).toBe(0);
    expect(scoreRun(run({ status: 'abandoned', clicks: 0 }), 3).total).toBe(0);
    expect(scoreRun(run({ clicks: 400, timeMs: 3_600_000, accuracy: 0, findPages: 9 }), 3).total).toBeGreaterThanOrEqual(1);
  });

  it('weights efficiency, accuracy and speed', () => {
    expect(scoreRun(run(), 3).total).toBe(100);
    // speed 0.5 → loses half of its 25 points
    expect(scoreRun(run({ timeMs: 120_000 }), 3).total).toBe(88);
    // 6 clicks vs par 3 → loses half of the 45 efficiency points; 60% accuracy → loses 12
    expect(scoreRun(run({ clicks: 6, accuracy: 60 }), 3).total).toBe(66);
  });

  it('rescales over known factors and marks the score provisional', () => {
    const s = scoreRun(run({ accuracy: null, timeMs: 120_000 }), null);
    expect(s.provisional).toBe(true);
    expect(s.total).toBe(50); // speed only, rescaled to 100
    expect(scoreRun(run(), 3).provisional).toBe(false);
  });

  it('takes a growing, capped percentage off for page search', () => {
    expect(findPenalty(0)).toBe(0);
    expect(findPenalty(1)).toBeCloseTo(0.1);
    expect(findPenalty(3)).toBeCloseTo(0.2);
    expect(findPenalty(20)).toBeCloseTo(0.3);
    const s = scoreRun(run({ findPages: 2 }), 3);
    expect(s.total).toBe(85);
    expect(s.findPoints).toBe(15);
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

  it('stays smooth for identical scores', () => {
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

describe('predictedScores', () => {
  it('is deterministic per board and harder bands score lower with more non-finishers', () => {
    expect(predictedScores(4, 'medium', 'daily-2026-12-11')).toEqual(predictedScores(4, 'medium', 'daily-2026-12-11'));
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const dnf = (xs: number[]) => xs.filter((s) => s === 0).length / xs.length;
    const easy = predictedScores(3, 'easy', 'b');
    const hard = predictedScores(5, 'hard', 'b');
    expect(median(easy)).toBeGreaterThan(median(hard));
    expect(dnf(easy)).toBeGreaterThan(0.05);
    expect(dnf(easy)).toBeLessThan(0.15);
    expect(dnf(hard)).toBeGreaterThan(0.3);
    expect(Math.max(...easy)).toBeLessThanOrEqual(100);
  });
});
