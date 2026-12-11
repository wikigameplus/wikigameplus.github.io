import { describe, expect, it } from 'vitest';
import { clickHistogram, crowdStats, median, OTHER, routeSankey, timeHistogram, type CrowdResult } from './crowd';

let n = 0;
function result(path: string[], over: Partial<CrowdResult> = {}): CrowdResult {
  const won = path.at(-1) === 'T';
  return {
    uid: `u${n++}`,
    status: won ? 'won' : 'lost',
    clicks: path.length - 1,
    timeMs: (path.length - 1) * 10_000,
    path,
    valid: true,
    accuracy: null,
    optimal: null,
    ...over,
  };
}

describe('median', () => {
  it('handles odd, even and empty inputs', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe('histograms', () => {
  it('bins clicks per count with an overflow bin', () => {
    const bins = clickHistogram([2, 3, 3, 20, 16], 15);
    expect(bins[0]).toMatchObject({ label: '2', count: 1 });
    expect(bins[1]).toMatchObject({ label: '3', count: 2 });
    expect(bins.at(-1)).toMatchObject({ label: '15+', min: 15, max: Infinity, count: 2 });
    expect(bins.reduce((s, b) => s + b.count, 0)).toBe(5);
  });

  it('bins times with a nice width and keeps every sample', () => {
    const times = [5_000, 25_000, 61_000, 90_000, 119_000];
    const bins = timeHistogram(times, 12);
    expect(bins.reduce((s, b) => s + b.count, 0)).toBe(times.length);
    expect(bins.length).toBeLessThanOrEqual(13);
    for (const t of times) expect(bins.filter((b) => t >= b.min && t < b.max)).toHaveLength(1);
  });
});

describe('routeSankey', () => {
  it('keys nodes by step, merges rare titles into Other and keeps the target', () => {
    const routes = [
      ['S', 'A', 'T'],
      ['S', 'A', 'B', 'T'],
      ['S', 'C', 'T'],
      ['S', 'D', 'A', 'T'],
    ];
    const { nodes, links } = routeSankey(routes, 'T', 1, 8);
    const names = new Set(nodes.map((x) => x.name));
    expect(names).toContain('0:S');
    expect(names).toContain('1:A');
    expect(names).toContain(`1:${OTHER}`);
    expect(names).toContain('2:T');
    expect(nodes.find((x) => x.name === '1:A')!.value).toBe(2);
    expect(nodes.find((x) => x.name === `1:${OTHER}`)!.value).toBe(2);
    // Every link goes from step k to step k + 1, so the graph is acyclic.
    const step = (name: string) => Number(name.split(':')[0]);
    for (const l of links) expect(step(l.target)).toBe(step(l.source) + 1);
    expect(links.find((l) => l.source === '0:S' && l.target === '1:A')!.value).toBe(2);
    // Flow is conserved at the start node.
    expect(links.filter((l) => l.source === '0:S').reduce((s, l) => s + l.value, 0)).toBe(4);
  });

  it('truncates routes after maxSteps', () => {
    const { nodes } = routeSankey([['S', 'A', 'B', 'C', 'D', 'T']], 'T', 5, 2);
    expect(Math.max(...nodes.map((x) => x.step))).toBe(2);
  });
});

describe('crowdStats', () => {
  const me = result(['S', 'A', 'T'], { uid: 'me', timeMs: 15_000, accuracy: 90, optimal: 2 });
  const results = [
    me,
    result(['S', 'A', 'B', 'T'], { accuracy: 70 }),
    result(['S', 'C', 'A', 'B', 'T'], { accuracy: 50, optimal: 2 }),
    result(['S', 'C', 'D'], { status: 'lost' }),
    result(['S', 'X', 'Y', 'T'], { valid: false }),
  ];

  it('summarizes players, finishers and medians', () => {
    const s = crowdStats(results, { target: 'T', uid: 'me' });
    expect(s.players).toBe(5);
    expect(s.finishers).toBe(4);
    expect(s.winRate).toBeCloseTo(0.8);
    expect(s.invalid).toBe(1);
    expect(s.medianClicks).toBe(3);
    expect(s.medianAccuracy).toBe(70);
    // Optimal falls back to the crowd-reported value.
    expect(s.optimal).toBe(2);
    expect(s.difficulty).toBe(1.5);
  });

  it('prefers the caller optimal for measured difficulty', () => {
    expect(crowdStats(results, { target: 'T', optimal: 3 }).difficulty).toBe(1);
  });

  it('ranks you among finishers', () => {
    const s = crowdStats(results, { target: 'T', uid: 'me' });
    expect(s.me).toEqual({ clicks: 1, time: 1, rank: 1, of: 4 });
    const loser = crowdStats(results, { target: 'T', uid: results[3].uid });
    expect(loser.me).toBeNull();
  });

  it('counts tie-breaking ranks by clicks then time', () => {
    const a = result(['S', 'A', 'T'], { uid: 'a', timeMs: 10_000 });
    const b = result(['S', 'B', 'T'], { uid: 'b', timeMs: 20_000 });
    const s = crowdStats([a, b], { target: 'T', uid: 'b' });
    expect(s.me).toEqual({ clicks: 0.5, time: 0, rank: 2, of: 2 });
  });

  it('finds hubs among valid players, excluding start and target', () => {
    const s = crowdStats(results, { target: 'T' });
    expect(s.hubs[0]).toMatchObject({ title: 'A', players: 3 });
    expect(s.hubs.map((h) => h.title)).not.toContain('S');
    expect(s.hubs.map((h) => h.title)).not.toContain('T');
    expect(s.hubs.map((h) => h.title)).not.toContain('X');
    const c = s.hubs.find((h) => h.title === 'C')!;
    expect(c.winRate).toBe(0.5);
    expect(c.share).toBe(0.5);
  });

  it('reports pages where the goal was one click away but players moved on', () => {
    const s = crowdStats(results, { target: 'T', linksToGoal: (t) => t === 'A' });
    // A → T taken once; A → B (missed) twice.
    expect(s.missedShortcuts).toEqual([{ title: 'A', missed: 2, visited: 3 }]);
    expect(crowdStats(results, { target: 'T' }).missedShortcuts).toEqual([]);
  });

  it('handles an empty board', () => {
    const s = crowdStats([], { target: 'T', uid: 'me' });
    expect(s).toMatchObject({ players: 0, finishers: 0, winRate: 0, medianClicks: null, difficulty: null, me: null });
    expect(s.sankey).toEqual({ nodes: [], links: [] });
  });
});
