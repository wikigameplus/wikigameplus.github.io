import type { Alternative, Analysis, Dist, Game, Grade, MoveAnalysis, OptimalPath, PageRecord } from '../../types';
import { db } from '../db';
import { isLinkAllowed } from '../rules';
import { parsePage } from '../wiki/api';
import { processArticle } from '../wiki/article';
import { accuracyOf, gradeMove, GRADE_ORDER } from './grade';
import { canonicalLinks, DistanceOracle, EXACT, fetchOutlinks, getBackwardIndex } from './graph';

export const ANALYSIS_VERSION = 1;

export interface AnalyzeProgress {
  stage: string;
  frac: number;
}

interface Options {
  signal?: AbortSignal;
  onProgress?: (p: AnalyzeProgress) => void;
}

/** Goal active on each path index: the next checkpoint not yet reached, else the target. */
export function goalsByStep(game: Game): string[] {
  const goals = [...game.puzzle.rules.checkpoints, game.puzzle.target];
  let gi = 0;
  return game.path.map((title) => {
    if (gi < goals.length - 1 && title === goals[gi]) gi++;
    return goals[gi];
  });
}

/** Page records for every page on the path, refetching the exact revision when links are missing (synced games). */
async function ensurePages(game: Game, signal?: AbortSignal): Promise<Record<string, PageRecord>> {
  const pages = { ...game.pages };
  for (const title of new Set(game.path)) {
    if (pages[title]?.links.length) continue;
    const parsed = await parsePage(title, { oldid: pages[title]?.revId, signal });
    const a = processArticle(parsed);
    pages[title] = { title, revId: a.revId, categories: a.categories, links: a.links };
  }
  return pages;
}

function minDist(ds: Dist[], fallback: Dist): Dist {
  if (!ds.length) return fallback;
  return { min: Math.min(...ds.map((d) => d.min)), max: Math.min(...ds.map((d) => d.max)) };
}

export async function analyzeGame(game: Game, opts: Options = {}): Promise<Analysis> {
  const { signal } = opts;
  const report = (stage: string, frac: number) => opts.onProgress?.({ stage, frac });
  const notes: string[] = [];
  const rules = game.puzzle.rules;

  report('Loading pages', 0.02);
  const pages = await ensurePages(game, signal);

  report('Resolving redirects', 0.08);
  const visited = [...new Set(game.path)];
  const outlinks = new Map<string, string[]>();
  for (const [i, title] of visited.entries()) {
    outlinks.set(title, await canonicalLinks(pages[title], signal));
    report('Resolving redirects', 0.08 + 0.12 * ((i + 1) / visited.length));
  }

  const goalAt = goalsByStep(game);
  const segStarts = [game.puzzle.start, ...rules.checkpoints];
  const segGoals = [...rules.checkpoints, game.puzzle.target];
  const goals = [...new Set([...goalAt, ...segGoals])];

  // One oracle per goal.
  const oracles = new Map<string, DistanceOracle>();
  for (const [gi, goal] of goals.entries()) {
    const base = 0.2 + 0.55 * (gi / goals.length);
    const span = 0.55 / goals.length;
    report(`Mapping links into "${goal}"`, base);
    const index = await getBackwardIndex(goal, {
      withL2: true,
      signal,
      onProgress: (f) => report(`Mapping links into "${goal}"`, base + span * 0.8 * f),
    });
    const oracle = new DistanceOracle(index);
    if (!index.l1Complete) {
      notes.push(
        `"${goal}" has more incoming links than the live API budget allows; distance-1 facts were verified page by page, deeper distances are bounds.`,
      );
    } else if (!index.l2) {
      notes.push(`"${goal}" has ${index.l1.size.toLocaleString()} incoming links, so the second backlink layer was skipped: distances of 3+ are bounds.`);
    } else if (!index.l2Complete) {
      notes.push(`Second backlink layer of "${goal}" is partial (${index.l2.size.toLocaleString()} pages mapped): some distances are bounds.`);
    }
    // Exact d=1 facts for every link on pages played toward this goal.
    const relevant = visited.filter((t) => goalAt.some((g, k) => g === goal && (game.path[k] === t || game.path[k + 1] === t)));
    await oracle.verify([...relevant, ...relevant.flatMap((t) => outlinks.get(t) ?? [])], signal);
    // Two passes so distances of visited pages feed into each other.
    for (let pass = 0; pass < 2; pass++) {
      for (const t of relevant) oracle.distFromOutlinks(t, outlinks.get(t) ?? []);
    }
    oracles.set(goal, oracle);
  }

  report('Grading moves', 0.8);
  const moves: MoveAnalysis[] = [];
  const stack: string[] = [game.path[0]];
  for (const m of game.moves) {
    const goal = goalAt[m.i];
    const oracle = oracles.get(goal)!;
    const fromRecord = pages[m.from];
    const fromLinks = outlinks.get(m.from) ?? [];
    const dFrom = oracle.distFromOutlinks(m.from, fromLinks);
    const dTo = m.to === goal ? EXACT(0) : oracle.distFromOutlinks(m.to, outlinks.get(m.to) ?? []);

    const allowed = fromRecord.links.filter((l) => isLinkAllowed(l, rules).ok);
    const options = new Map<string, Alternative>();
    for (const l of allowed) {
      const canonical = fromLinks[l.i];
      if (options.has(canonical)) continue;
      options.set(canonical, {
        i: l.i,
        title: l.title,
        canonical,
        text: l.text,
        d: oracle.dist(canonical),
        region: l.region,
        section: l.section,
        posPct: fromRecord.linkPos?.[l.i] ?? null,
      });
    }
    const opts = [...options.values()];
    const best = minDist(opts.map((o) => o.d), dTo);
    const earlyExact = rules.exactClicks !== null && m.i + 1 < rules.exactClicks;
    const targetWasLinked = !earlyExact && m.to !== goal && options.has(goal);
    const alternatives = opts
      .filter((o) => o.d.max < dTo.min)
      .sort((a, b) => a.d.max - b.d.max || (a.posPct ?? 1) - (b.posPct ?? 1))
      .slice(0, 5);
    const bestCount = best.min === best.max ? opts.filter((o) => o.d.min === best.min && o.d.max === best.max).length : 0;

    let hopValid: boolean;
    if (m.viaBack) {
      hopValid = stack.length >= 2 && stack[stack.length - 2] === m.to;
      stack.pop();
    } else {
      hopValid = m.linkIndex !== null && fromLinks[m.linkIndex] === m.to;
      stack.push(m.to);
    }

    moves.push({
      i: m.i,
      from: m.from,
      to: m.to,
      goal,
      dFrom,
      dTo,
      best,
      grade: gradeMove({ dFrom, dTo, best, targetWasLinked }),
      alternatives,
      bestCount,
      targetWasLinked,
      hopValid,
      loop: game.path.slice(0, m.i + 1).includes(m.to),
    });
  }

  const dByStep = game.path.map((title, k) => {
    const oracle = oracles.get(goalAt[k])!;
    return title === goalAt[k] ? EXACT(0) : oracle.distFromOutlinks(title, outlinks.get(title) ?? []);
  });

  report('Finding shortest paths', 0.9);
  const optimal: OptimalPath[] = [];
  for (const [i, from] of segStarts.entries()) {
    const goal = segGoals[i];
    const oracle = oracles.get(goal)!;
    const links = outlinks.get(from) ?? (await fetchOutlinks(from, signal));
    await oracle.verify(links, signal);
    const { path, firstSteps } = oracle.shortestPath(from, links);
    optimal.push({ goal, from, d: oracle.distFromOutlinks(from, links), path, firstSteps });
  }

  const grades = moves.map((m) => m.grade);
  const gradeCounts = Object.fromEntries(GRADE_ORDER.map((g) => [g, 0])) as Record<Grade, number>;
  for (const g of grades) gradeCounts[g]++;
  const optimalExact = optimal.every((o) => o.d.min === o.d.max);
  const optimalClicks = optimal.reduce((s, o) => s + o.d.max, 0);
  const efficiency =
    game.status === 'won' && optimalExact && game.moves.length ? Math.min(1, optimalClicks / game.moves.length) : null;
  if (moves.some((m) => !m.hopValid)) notes.push('Some recorded clicks do not match the links on the page they came from.');

  const analysis: Analysis = {
    gameId: game.id,
    version: ANALYSIS_VERSION,
    provider: 'live',
    createdAt: Date.now(),
    goals: goalAt,
    dByStep,
    optimal,
    moves,
    accuracy: accuracyOf(grades),
    efficiency,
    gradeCounts,
    notes,
  };
  report('Done', 1);
  return analysis;
}

/** Cached analysis for a game, computing (and storing) it when missing or outdated. */
export async function getOrAnalyze(game: Game, opts: Options = {}): Promise<Analysis> {
  const existing = await db.analyses.get(game.id);
  if (existing && existing.version === ANALYSIS_VERSION) return existing;
  const analysis = await analyzeGame(game, opts);
  await db.analyses.put(analysis);
  return analysis;
}
