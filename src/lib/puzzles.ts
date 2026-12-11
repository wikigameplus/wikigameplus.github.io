import type { Puzzle, Ruleset } from '../types';
import { BROAD, NICHE } from './pool';
import { hashString, mulberry32, pick } from './rng';
import { CHALLENGES, DEFAULT_RULES, type Difficulty } from './rules';
import { api, type QueryResponse, type QueryPage } from './wiki/api';

interface RandomPage extends QueryPage {
  length?: number;
  pageprops?: { disambiguation?: string };
  pageviews?: Record<string, number | null>;
}

/**
 * A random article with at least `minDailyViews` average daily views over the
 * last two weeks, excluding disambiguation pages, lists and stubs.
 */
export async function randomArticle(minDailyViews: number, signal?: AbortSignal): Promise<string | null> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const json = await api<QueryResponse<RandomPage>>(
      {
        action: 'query',
        generator: 'random',
        grnnamespace: 0,
        grnlimit: 20,
        prop: 'pageviews|pageprops|info',
        pvipdays: 14,
        ppprop: 'disambiguation',
      },
      signal,
    );
    const ok = (json.query?.pages ?? []).filter((p) => {
      if (p.pageprops?.disambiguation !== undefined) return false;
      if ((p.length ?? 0) < 4000 || /^(List|Lists|Index|Outline) of /.test(p.title)) return false;
      const views = Object.values(p.pageviews ?? {}).map((v) => v ?? 0);
      const avg = views.length ? views.reduce((a, b) => a + b, 0) / views.length : 0;
      return avg >= minDailyViews;
    });
    if (ok.length) return pick(ok).title;
  }
  return null;
}

const VIEW_FLOOR: Record<Difficulty, { start: number; target: number }> = {
  easy: { start: 30, target: 0 },
  medium: { start: 10, target: 150 },
  hard: { start: 3, target: 25 },
};

/** Random start/target pair for Standard play and challenges. */
export async function generatePuzzle(
  difficulty: Difficulty,
  rules: Ruleset = DEFAULT_RULES,
  opts: { target?: string; checkpoints?: number; signal?: AbortSignal } = {},
): Promise<Puzzle> {
  const floor = VIEW_FLOOR[difficulty];
  const [startRandom, targetRandom] = await Promise.all([
    randomArticle(floor.start, opts.signal),
    opts.target || difficulty === 'easy' ? Promise.resolve(null) : randomArticle(floor.target, opts.signal),
  ]);
  const target = opts.target ?? targetRandom ?? pick(BROAD);
  let start = startRandom ?? pick(NICHE);
  if (start === target) start = pick(NICHE.filter((t) => t !== target));
  const checkpoints: string[] = [];
  while (checkpoints.length < (opts.checkpoints ?? 0)) {
    const cp = pick(BROAD);
    if (cp !== start && cp !== target && !checkpoints.includes(cp)) checkpoints.push(cp);
  }
  return {
    start,
    target,
    rules: { ...rules, checkpoints: checkpoints.length ? checkpoints : rules.checkpoints },
  };
}

export async function generateChallengePuzzle(challengeId: string, signal?: AbortSignal): Promise<Puzzle> {
  const preset = CHALLENGES.find((c) => c.id === challengeId);
  if (!preset) throw new Error(`Unknown challenge "${challengeId}"`);
  return generatePuzzle(preset.difficulty, { ...DEFAULT_RULES, ...preset.rules }, {
    target: preset.target,
    checkpoints: preset.checkpoints,
    signal,
  });
}

// ---------- Daily ----------

/** UTC date key, so the daily flips at the same moment for everyone. */
export function todayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export interface DailyInfo {
  dateKey: string;
  boardId: string;
  band: Difficulty;
  puzzle: Puzzle;
}

/**
 * Deterministic daily puzzle: Mon–Tue easy (broad → broad), Wed–Fri medium
 * (niche → broad), Sat–Sun hard (niche → niche).
 */
export function dailyPuzzle(dateKey: string): DailyInfo {
  const weekday = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
  const band: Difficulty = weekday === 1 || weekday === 2 ? 'easy' : weekday >= 3 && weekday <= 5 ? 'medium' : 'hard';
  const rand = mulberry32(hashString(`wikigameplus-daily-${dateKey}`));
  const startPool = band === 'easy' ? BROAD : NICHE;
  const targetPool = band === 'hard' ? NICHE : BROAD;
  const start = pick(startPool, rand);
  let target = pick(targetPool, rand);
  while (target === start) target = pick(targetPool, rand);
  return {
    dateKey,
    boardId: `daily-${dateKey}`,
    band,
    puzzle: { start, target, rules: { ...DEFAULT_RULES } },
  };
}
