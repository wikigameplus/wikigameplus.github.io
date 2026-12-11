import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from '../rules';
import type { Alternative, Analysis, Game, Grade, Move, MoveAnalysis } from '../../types';
import { readingStats } from './reading';

function move(i: number, over: Partial<Move> = {}): Move {
  return {
    i,
    from: `P${i}`,
    to: `P${i + 1}`,
    linkIndex: 0,
    viaBack: false,
    t: 0,
    dwellMs: 10_000,
    loadMs: 0,
    scrollMax: 0.5,
    firstScrollMs: 1000,
    linkRegion: 'body',
    linkSection: 'History',
    linkPosPct: 0.5,
    anchorText: 'x',
    findUsed: false,
    findBlocked: 0,
    hidden: false,
    ...over,
  };
}

function game(moves: Move[]): Game {
  return {
    id: 'g',
    mode: 'standard',
    puzzle: { start: 'P0', target: 'T', rules: DEFAULT_RULES },
    startedAt: 0,
    endedAt: 1,
    status: 'won',
    activeMs: 0,
    path: ['P0', ...moves.map((m) => m.to)],
    moves,
    pages: {},
    checkpointsHit: 0,
  };
}

const D = (n: number) => ({ min: n, max: n });

function alt(d: number, posPct: number | null): Alternative {
  return { i: 1, title: 'A', canonical: 'A', text: 'A', d: D(d), region: 'body', section: '', posPct };
}

function analysis(entries: { grade: Grade; alternatives?: Alternative[] }[]): Analysis {
  const moves = entries.map(
    (e, i): MoveAnalysis => ({
      i,
      from: `P${i}`,
      to: `P${i + 1}`,
      goal: 'T',
      dFrom: D(3),
      dTo: D(3),
      best: D(2),
      grade: e.grade,
      alternatives: e.alternatives ?? [],
      bestCount: 1,
      targetWasLinked: false,
      hopValid: true,
      loop: false,
    }),
  );
  return {
    gameId: 'g',
    version: 1,
    provider: 'live',
    createdAt: 0,
    goals: [],
    dByStep: [],
    optimal: [],
    moves,
    accuracy: 0,
    efficiency: null,
    gradeCounts: { best: 0, good: 0, unclear: 0, inaccuracy: 0, mistake: 0, blunder: 0, 'missed-win': 0 },
    notes: [],
  };
}

describe('readingStats', () => {
  it('handles a game without moves', () => {
    const r = readingStats(game([]), null);
    expect(r.steps).toEqual([]);
    expect(r.medianDwell).toBe(0);
    expect(r.leadShare).toBeNull();
    expect(r.avgClickPos).toBeNull();
    expect(r.avgMissedBestPos).toBeNull();
    expect(r.missedAboveShare).toBeNull();
    expect(r.avgScroll).toBeNull();
    expect(r.hesitations).toBe(0);
  });

  it('counts back moves separately and keeps them out of click-origin stats', () => {
    const moves = [
      move(0, { linkRegion: 'lead', linkPosPct: 0.1 }),
      move(1, { viaBack: true, linkIndex: null, linkRegion: null, linkSection: null, linkPosPct: null }),
      move(2, { linkRegion: 'body', linkPosPct: 0.3 }),
    ];
    const r = readingStats(game(moves), null);
    expect(r.backCount).toBe(1);
    expect(r.regionCounts.lead).toBe(1);
    expect(r.regionCounts.body).toBe(1);
    expect(r.leadShare).toBe(0.5);
    expect(r.avgClickPos).toBeCloseTo(0.2);
    expect(r.steps[1].region).toBeNull();
    expect(r.steps[1].posPct).toBeNull();
  });

  it('ignores missing positions for clicks and alternatives', () => {
    const moves = [move(0, { linkPosPct: null }), move(1, { linkPosPct: 0.8 }), move(2, { linkPosPct: 0.6 })];
    const a = analysis([
      { grade: 'mistake', alternatives: [alt(1, null)] },
      // Best tier is d=1; its highest-placed link with a known position wins, d=2 is ignored.
      { grade: 'mistake', alternatives: [alt(1, null), alt(1, 0.4), alt(1, 0.2), alt(2, 0.05)] },
      { grade: 'best' },
    ]);
    const r = readingStats(game(moves), a);
    expect(r.avgClickPos).toBeCloseTo(0.7);
    expect(r.steps.map((s) => s.bestAltPos)).toEqual([null, 0.2, null]);
    expect(r.avgMissedBestPos).toBeCloseTo(0.2);
    expect(r.missedAboveShare).toBe(1);
  });

  it('flags hesitation only for long dwell followed by a bad move', () => {
    const moves = [
      move(0, { dwellMs: 10_000 }),
      move(1, { dwellMs: 10_000 }),
      move(2, { dwellMs: 50_000 }),
      move(3, { dwellMs: 50_000 }),
      move(4, { dwellMs: 10_000 }),
    ];
    const a = analysis([{ grade: 'blunder' }, { grade: 'best' }, { grade: 'mistake' }, { grade: 'good' }, { grade: 'blunder' }]);
    const r = readingStats(game(moves), a);
    expect(r.medianDwell).toBe(10_000);
    expect(r.steps.map((s) => s.hesitation)).toEqual([false, false, true, false, false]);
    expect(r.hesitations).toBe(1);
    // Without grades nothing can be called a hesitation.
    expect(readingStats(game(moves), null).hesitations).toBe(0);
  });
});
