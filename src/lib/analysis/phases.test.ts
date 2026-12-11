import { describe, expect, it } from 'vitest';
import { compactCount, detectPhases } from './phases';

describe('detectPhases', () => {
  it('copes with all-null data', () => {
    const r = detectPhases([null, null, null, null], [null, null, null, null], 4);
    expect(r.strategy).toBe('wandering');
    expect(r.pivot).toBeNull();
    expect(r.zoomOut).toBeNull();
    expect(r.homeIn).toBeNull();
    expect(r.homeInSimGain).toBeNull();
    expect(r.summary).toMatch(/unavailable/);
  });

  it('tolerates arrays shorter than the path', () => {
    const r = detectPhases([], [], 5, { endsAtTarget: true });
    expect(r.pivot).toBeNull();
    expect(r.homeInSimGain).toBeNull();
  });

  it('classifies a single page or a single click as instant', () => {
    expect(detectPhases([0.4], [100], 1).strategy).toBe('instant');
    const one = detectPhases([0.4, 1], [100, 5000], 2, { endsAtTarget: true });
    expect(one.strategy).toBe('instant');
    expect(one.pivot).toBeNull();
    expect(one.summary).toMatch(/single click/);
  });

  it('classifies a steady rise without a hub as direct', () => {
    const r = detectPhases([0.2, 0.35, 0.5, 0.7, 1], [800, 1200, 900, 1500, 600], 5, {
      titles: ['A', 'B', 'C', 'D', 'T'],
      endsAtTarget: true,
    });
    expect(r.strategy).toBe('direct');
    expect(r.pivot).toBeNull();
    expect(r.summary).toContain('0.20');
    expect(r.summary).toContain('0.70');
  });

  it('tolerates a small dip in an otherwise rising route', () => {
    const r = detectPhases([0.2, 0.4, 0.38, 0.6, 1], [100, 100, 100, 100, 100], 5, { endsAtTarget: true });
    expect(r.strategy).toBe('direct');
  });

  it('detects a hub climb followed by homing in', () => {
    const r = detectPhases([0.21, 0.15, 0.3, 0.78, 1], [500, 3000, 412_000, 2000, 900], 5, {
      titles: ['Start', 'Mid', 'United States', 'Near', 'Target'],
      endsAtTarget: true,
    });
    expect(r.strategy).toBe('hub-first');
    expect(r.pivot).toBe(2);
    expect(r.zoomOut).toEqual([0, 2]);
    expect(r.homeIn).toEqual([2, 4]);
    expect(r.homeInSimGain).toBeCloseTo(0.48);
    expect(r.summary).toContain('"United States" (412k incoming links) at step 2');
    expect(r.summary).toContain('from 0.30 to 0.78');
  });

  it('never picks the target as pivot', () => {
    const r = detectPhases([0.1, 0.2, 0.4, 1], [100, 150, 120, 5_000_000], 4, { endsAtTarget: true });
    expect(r.pivot).toBeNull();
  });

  it('requires the hub to be clearly bigger than the start', () => {
    const r = detectPhases([0.1, 0.2, 0.4, 1], [1000, 2000, 1500, 10], 4, { endsAtTarget: true });
    expect(r.pivot).toBeNull();
  });

  it('still finds a hub when the start is unknown', () => {
    const r = detectPhases([null, null, null, null], [null, 50, 80_000, 10], 4, { endsAtTarget: true });
    expect(r.pivot).toBe(2);
    expect(r.strategy).toBe('hub-first');
    expect(r.homeInSimGain).toBeNull();
    expect(r.summary).toMatch(/straight to the target/);
  });

  it('calls a hub without a later rise wandering', () => {
    const r = detectPhases([0.3, 0.5, 0.4, 0.35], [100, 200_000, 300, 200], 4);
    expect(r.pivot).toBe(1);
    expect(r.strategy).toBe('wandering');
    expect(r.homeInSimGain).toBeCloseTo(-0.15);
  });

  it('calls oscillating similarity wandering', () => {
    const r = detectPhases([0.2, 0.5, 0.2, 0.5, 0.2, 0.45], [300, 400, 300, 400, 300, 350], 6);
    expect(r.strategy).toBe('wandering');
    expect(r.summary).toMatch(/up and down/);
  });

  it('calls a looping route wandering even when similarity rises', () => {
    const r = detectPhases([0.2, 0.3, 0.2, 0.3, 0.6, 1], [300, 400, 300, 400, 350, 200], 6, {
      titles: ['A', 'B', 'A', 'B', 'C', 'T'],
      endsAtTarget: true,
    });
    expect(r.strategy).toBe('wandering');
    expect(r.summary).toMatch(/revisited/);
  });
});

describe('compactCount', () => {
  it('formats counts compactly', () => {
    expect(compactCount(412)).toBe('412');
    expect(compactCount(412_345)).toBe('412k');
    expect(compactCount(999_700)).toBe('1M');
    expect(compactCount(2_340_000)).toBe('2.3M');
  });
});
