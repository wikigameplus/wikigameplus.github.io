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

/** One bell curve over solved scores plus the share of players who didn't finish. */
export interface BellCurve {
  mean: number;
  sd: number;
  /** Share of runs that did not finish (0..1). */
  dnf: number;
  /** Real players folded into the curve. */
  players: number;
}

/** Real players needed before they weigh as much as the prediction. */
export const PRIOR_WEIGHT = 30;

function bellOf(scores: number[]): Omit<BellCurve, 'players'> {
  const solved = scores.filter((s) => s > 0);
  const mean = solved.length ? solved.reduce((a, b) => a + b, 0) / solved.length : 50;
  const variance = solved.length ? solved.reduce((a, b) => a + (b - mean) ** 2, 0) / solved.length : 400;
  return { mean, sd: Math.sqrt(variance), dnf: scores.length ? 1 - solved.length / scores.length : 0 };
}

/** Bell curve predicted for a puzzle from its difficulty band and par. */
export function predictedBell(par: number, band: Difficulty, seed: string): BellCurve {
  return { ...bellOf(predictedScores(par, band, seed)), players: 0 };
}

/**
 * Moves the predicted curve toward real results. The prediction counts as PRIOR_WEIGHT
 * players, so a handful of early finishers can only nudge it; with many players the
 * real distribution dominates.
 */
export function blendBell(prior: BellCurve, real: number[]): BellCurve {
  if (!real.length) return prior;
  const r = bellOf(real);
  const solvedReal = real.filter((s) => s > 0).length;
  const k = PRIOR_WEIGHT;
  const w = solvedReal / (solvedReal + k);
  const mean = prior.mean + w * (r.mean - prior.mean);
  // Pooled variance (each side around the blended mean), floored so the bell never collapses.
  const variance =
    (1 - w) * (prior.sd ** 2 + (prior.mean - mean) ** 2) + w * (r.sd ** 2 + (r.mean - mean) ** 2);
  const wd = real.length / (real.length + k);
  return {
    mean,
    sd: Math.max(4, Math.sqrt(variance)),
    dnf: prior.dnf + wd * (r.dnf - prior.dnf),
    players: real.length,
  };
}

function normalCdf(z: number): number {
  // Abramowitz–Stegun 7.1.26 approximation of erf.
  const t = 1 / (1 + (0.3275911 * Math.abs(z)) / Math.SQRT2);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Share of players expected to score below `mine`: everyone who didn't finish, plus the bell below you. */
export function bellPercentile(c: BellCurve, mine: number): number {
  if (mine <= 0) return 0;
  return c.dnf + (1 - c.dnf) * normalCdf((mine - c.mean) / Math.max(1, c.sd));
}

/** Bell height (0..1) at score x. */
export function bellHeight(c: BellCurve, x: number): number {
  return Math.exp(-0.5 * ((x - c.mean) / Math.max(1, c.sd)) ** 2);
}
