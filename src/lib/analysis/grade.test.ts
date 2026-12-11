import { describe, expect, it } from 'vitest';
import type { Dist } from '../../types';
import { accuracyOf, gradeMove } from './grade';
import { DistanceOracle, type BackwardIndex } from './graph';

const d = (min: number, max = min): Dist => ({ min, max });
const INF = Infinity;

describe('gradeMove', () => {
  it('rates reaching the goal and the best option as best', () => {
    expect(gradeMove({ dFrom: d(1), dTo: d(0), best: d(0), targetWasLinked: true })).toBe('best');
    expect(gradeMove({ dFrom: d(3), dTo: d(2), best: d(2), targetWasLinked: false })).toBe('best');
  });

  it('flags ignoring a direct link to the goal', () => {
    expect(gradeMove({ dFrom: d(1), dTo: d(1), best: d(0), targetWasLinked: true })).toBe('missed-win');
  });

  it('scales with clicks lost versus the best option', () => {
    expect(gradeMove({ dFrom: d(3), dTo: d(3), best: d(2), targetWasLinked: false })).toBe('inaccuracy');
    expect(gradeMove({ dFrom: d(2), dTo: d(3), best: d(1), targetWasLinked: false })).toBe('mistake');
    expect(gradeMove({ dFrom: d(2), dTo: d(4), best: d(1), targetWasLinked: false })).toBe('blunder');
  });

  it('stays honest when distances are only bounds', () => {
    expect(gradeMove({ dFrom: d(3, INF), dTo: d(2, INF), best: d(2, INF), targetWasLinked: false })).toBe('unclear');
    expect(gradeMove({ dFrom: d(4, INF), dTo: d(2, 3), best: d(2, 2), targetWasLinked: false })).toBe('good');
    expect(gradeMove({ dFrom: d(2), dTo: d(3, INF), best: d(1), targetWasLinked: false })).toBe('mistake');
  });

  it('averages accuracy', () => {
    expect(accuracyOf([])).toBe(0);
    expect(accuracyOf(['best', 'blunder'])).toBe(50);
  });
});

describe('DistanceOracle', () => {
  const index: BackwardIndex = {
    goal: 'Goal',
    l1: new Set(['A', 'B']),
    l1Complete: true,
    l2: new Map([['C', 'A']]),
    l2Complete: true,
  };

  it('derives exact distances from complete layers', () => {
    const o = new DistanceOracle(index);
    expect(o.dist('Goal')).toEqual(d(0));
    expect(o.dist('A')).toEqual(d(1));
    expect(o.dist('C')).toEqual(d(2));
    expect(o.dist('Z')).toEqual(d(3, INF));
  });

  it('propagates through outlinks and rebuilds a shortest path', () => {
    const o = new DistanceOracle(index);
    expect(o.distFromOutlinks('P', ['X', 'C'])).toEqual(d(3));
    expect(o.shortestPath('P', ['X', 'C'])).toEqual({ path: ['P', 'C', 'A', 'Goal'], firstSteps: 1 });
  });

  it('only trusts membership when L1 is truncated', () => {
    const o = new DistanceOracle({ ...index, l1Complete: false, l2: null, l2Complete: false });
    expect(o.dist('A')).toEqual(d(1));
    expect(o.dist('Z')).toEqual(d(1, INF));
    o.verifiedNotL1.add('Z');
    expect(o.dist('Z')).toEqual(d(2, INF));
  });
});
