import { describe, expect, it } from 'vitest';
import { bellPercentile, blendBell, findPenalty, predictedBell, predictedScores, scoreRun, type BellCurve, type RunInput } from './score';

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

describe('bell curve', () => {
  const prior: BellCurve = { mean: 60, sd: 15, dnf: 0.2, players: 0 };

  it('barely moves for a few players and follows many', () => {
    const few = blendBell(prior, [95, 97, 99]);
    expect(few.mean).toBeGreaterThan(60);
    expect(few.mean).toBeLessThan(65);
    const many = blendBell(prior, Array.from({ length: 600 }, (_, i) => 90 + (i % 5)));
    expect(many.mean).toBeGreaterThan(88);
    expect(many.players).toBe(600);
    expect(blendBell(prior, [])).toEqual(prior);
  });

  it('counts non-finishers below every solve', () => {
    expect(bellPercentile(prior, 0)).toBe(0);
    expect(bellPercentile(prior, 60)).toBeCloseTo(0.2 + 0.8 * 0.5, 2);
    expect(bellPercentile(prior, 100)).toBeGreaterThan(0.95);
  });

  it('predicts a plausible bell per band', () => {
    const easy = predictedBell(3, 'easy', 'x');
    const hard = predictedBell(5, 'hard', 'x');
    expect(easy.mean).toBeGreaterThan(hard.mean);
    expect(hard.dnf).toBeGreaterThan(easy.dnf);
    expect(easy.sd).toBeGreaterThan(3);
  });
});
