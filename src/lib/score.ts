// Daily score (0–100) and the smoothed score distribution drawn under it.

export interface ScoreInput {
  status: 'won' | 'lost' | 'abandoned' | 'playing';
  clicks: number;
  timeMs: number;
}

/**
 * 0 for unsolved runs; otherwise 75% click efficiency (par / clicks) + 25% speed
 * (halves every 2 minutes), never below 1 for a solve.
 * `par` is the optimal click count when known, else the best solve on the board.
 */
export function dailyScore(r: ScoreInput, par: number | null): number {
  if (r.status !== 'won' || r.clicks <= 0) return 0;
  const efficiency = Math.min(1, (par ?? r.clicks) / r.clicks);
  const speed = 1 / (1 + r.timeMs / 120_000);
  return Math.max(1, Math.round(100 * (0.75 * efficiency + 0.25 * speed)));
}

/** Share of `scores` strictly below `mine` (0..1). */
export function percentileOf(scores: number[], mine: number): number {
  if (!scores.length) return 0;
  return scores.filter((s) => s < mine).length / scores.length;
}

/**
 * Gaussian kernel density of `scores` sampled at 0..100 (101 points), normalized so the
 * peak is 1. Bandwidth: Silverman's rule, at least 4 points so small boards stay smooth.
 */
export function densityCurve(scores: number[], samples = 101): number[] {
  if (!scores.length) return new Array<number>(samples).fill(0);
  const n = scores.length;
  const mean = scores.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
  const h = Math.max(4, 1.06 * (sd || 10) * n ** -0.2);
  const ys = Array.from({ length: samples }, (_, i) => {
    const x = (100 * i) / (samples - 1);
    let sum = 0;
    for (const s of scores) sum += Math.exp(-0.5 * ((x - s) / h) ** 2);
    return sum;
  });
  const peak = Math.max(...ys);
  return ys.map((y) => (peak > 0 ? y / peak : 0));
}
