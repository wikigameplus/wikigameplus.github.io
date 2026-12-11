// Overall run score (0–100) from several factors, and the smoothed score distribution.

import type { Analysis, Game } from '../types';
import { hashString, mulberry32 } from './rng';
import type { Difficulty } from './rules';

/** What a score needs to know about one run (a local game or a board result). */
export interface RunInput {
  status: 'won' | 'lost' | 'abandoned' | 'playing';
  clicks: number;
  timeMs: number;
  /** Move accuracy 0–100 from the analysis, null until analysed. */
  accuracy: number | null;
  /** Pages on which page search (find-in-page) was used. */
  findPages: number;
}

export type ScoreFactor = 'efficiency' | 'accuracy' | 'speed';

export const SCORE_WEIGHTS: Record<ScoreFactor, number> = {
  efficiency: 45,
  accuracy: 30,
  speed: 25,
};

export interface ScorePart {
  key: ScoreFactor;
  /** 0..1, null when not known yet (no par, not analysed). */
  value: number | null;
  /** Points contributed before the search penalty (weights rescaled over known factors). */
  points: number;
  max: number;
}

export interface ScoreBreakdown {
  total: number;
  solved: boolean;
  /** Some factors are unknown; the known ones were rescaled to 100. */
  provisional: boolean;
  parts: ScorePart[];
  findPages: number;
  /** Fraction taken off for page search (0..0.3). */
  findPenalty: number;
  /** Points removed by the search penalty. */
  findPoints: number;
}

/** −10% for searching one page, −5% more per extra page, capped at −30%. */
export function findPenalty(pages: number): number {
  return pages <= 0 ? 0 : Math.min(0.3, 0.1 + 0.05 * (pages - 1));
}

/** Speed factor: 1 at 0 s, halves every 2 minutes of active time. */
export function speedFactor(timeMs: number): number {
  return 1 / (1 + timeMs / 120_000);
}

/**
 * Overall score of a run.
 * - Unsolved runs score 0.
 * - Efficiency = par / clicks, where par is the optimal click count (or the best solve on a board).
 * - Accuracy = analysis move accuracy.
 * - Speed halves every 2 minutes.
 * Unknown factors are dropped and the rest rescaled (marked provisional); page search then
 * takes a percentage off. A solve never scores below 1.
 */
export function scoreRun(r: RunInput, par: number | null): ScoreBreakdown {
  const solved = r.status === 'won' && r.clicks > 0;
  const values: Record<ScoreFactor, number | null> = {
    efficiency: solved && par !== null ? Math.min(1, par / r.clicks) : null,
    accuracy: solved && r.accuracy !== null ? Math.min(1, Math.max(0, r.accuracy / 100)) : null,
    speed: solved ? speedFactor(r.timeMs) : null,
  };
  const keys = Object.keys(SCORE_WEIGHTS) as ScoreFactor[];
  const knownWeight = keys.reduce((s, k) => s + (values[k] === null ? 0 : SCORE_WEIGHTS[k]), 0);
  const scale = knownWeight ? 100 / knownWeight : 0;
  const parts = keys.map((key) => {
    const value = values[key];
    const max = value === null ? 0 : SCORE_WEIGHTS[key] * scale;
    return { key, value, max, points: value === null ? 0 : value * max };
  });
  const raw = parts.reduce((s, p) => s + p.points, 0);
  const penalty = solved ? findPenalty(r.findPages) : 0;
  const total = solved ? Math.max(1, Math.round(raw * (1 - penalty))) : 0;
  return {
    total,
    solved,
    provisional: solved && parts.some((p) => p.value === null),
    parts,
    findPages: r.findPages,
    findPenalty: penalty,
    findPoints: Math.round(raw * penalty),
  };
}

/** Score inputs for a local game (accuracy only once the analysis exists). */
export function runOfGame(game: Game, analysis: Analysis | null): RunInput {
  return {
    status: game.status,
    clicks: game.moves.length,
    timeMs: game.activeMs,
    accuracy: analysis && game.moves.length ? analysis.accuracy : null,
    findPages: game.moves.filter((m) => m.findUsed).length,
  };
}

/** Sum of the optimal segment lengths when all are exact, else null. */
export function parOf(analysis: Analysis | null): number | null {
  if (!analysis?.optimal.length || analysis.optimal.some((o) => o.d.min !== o.d.max)) return null;
  return analysis.optimal.reduce((s, o) => s + o.d.max, 0);
}

/** Final score of a local game, or null when it still needs the analysis (lists show '—'). */
export function finalScore(game: Game, analysis: Analysis | null): number | null {
  if (game.status === 'playing') return null;
  const s = scoreRun(runOfGame(game, analysis), parOf(analysis));
  return s.provisional ? null : s.total;
}

/** Share of `scores` strictly below `mine` (0..1). */
export function percentileOf(scores: number[], mine: number): number {
  if (!scores.length) return 0;
  return scores.filter((s) => s < mine).length / scores.length;
}

const PLAYER_MODEL: Record<Difficulty, { solveRate: number; extraClicks: number; secPerClick: number }> = {
  easy: { solveRate: 0.9, extraClicks: 1.6, secPerClick: 13 },
  medium: { solveRate: 0.78, extraClicks: 2.6, secPerClick: 17 },
  hard: { solveRate: 0.62, extraClicks: 4, secPerClick: 21 },
};

/** Typical shortest path length by band, used until the real optimum is known. */
export const DEFAULT_PAR: Record<Difficulty, number> = { easy: 3, medium: 4, hard: 5 };

/**
 * Predicted scores for a puzzle from a simple player model, deterministic per `seed`:
 * solve rate, extra clicks over par (geometric), seconds per click (log-normal), move
 * accuracy falling with wasted clicks, and ~1 in 4 players using page search.
 */
export function predictedScores(par: number, band: Difficulty, seed: string, n = 1500): number[] {
  const m = PLAYER_MODEL[band];
  const rand = mulberry32(hashString(`predict:${seed}:${par}:${band}`));
  const normal = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (rand() > m.solveRate) {
      out.push(0);
      continue;
    }
    const extra = Math.floor(-Math.log(1 - rand()) * m.extraClicks);
    const clicks = par + extra;
    const timeMs = clicks * m.secPerClick * 1000 * Math.exp(0.5 * normal());
    const accuracy = Math.min(100, Math.max(15, 100 * (par / clicks) ** 0.6 + 8 * normal()));
    const u = rand();
    const findPages = u < 0.08 ? 2 : u < 0.25 ? 1 : 0;
    out.push(scoreRun({ status: 'won', clicks, timeMs, accuracy, findPages }, par).total);
  }
  return out;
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
