import { describe, expect, it } from 'vitest';
import { dailyPuzzle } from './puzzles';
import { decodePuzzle, DEFAULT_RULES, encodePuzzle, isLinkAllowed, seedBoardId } from './rules';
import type { ArticleLink, Puzzle } from '../types';

describe('puzzle seeds', () => {
  const puzzle: Puzzle = {
    start: 'Café',
    target: 'Schrödinger\'s cat',
    rules: { ...DEFAULT_RULES, back: false, regions: ['lead', 'body'], checkpoints: ['Moon'], timeLimitSec: 90 },
  };

  it('round-trips unicode titles and rules', () => {
    expect(decodePuzzle(encodePuzzle(puzzle))).toEqual(puzzle);
    expect(seedBoardId(puzzle)).toBe(seedBoardId(structuredClone(puzzle)));
  });

  it('rejects garbage and ignores mistyped rule fields', () => {
    expect(decodePuzzle('not-a-seed')).toBeNull();
    const raw = btoa(JSON.stringify({ s: 'A', t: 'B', r: { back: 'nope', clickLimit: 5 } }));
    expect(decodePuzzle(raw)?.rules).toEqual({ ...DEFAULT_RULES, clickLimit: 5 });
  });
});

describe('dailyPuzzle', () => {
  it('is deterministic per date and bands by weekday', () => {
    expect(dailyPuzzle('2026-12-14')).toEqual(dailyPuzzle('2026-12-14'));
    expect(dailyPuzzle('2026-12-14').band).toBe('easy'); // Monday
    expect(dailyPuzzle('2026-12-16').band).toBe('medium'); // Wednesday
    expect(dailyPuzzle('2026-12-13').band).toBe('hard'); // Sunday
    const p = dailyPuzzle('2026-12-11').puzzle;
    expect(p.start).not.toBe(p.target);
  });
});

describe('isLinkAllowed', () => {
  const link: ArticleLink = { i: 0, title: 'France', text: 'France', region: 'body', section: 'History', redirect: false, firstRank: 4 };
  it('enforces regions, first-N and bans', () => {
    expect(isLinkAllowed(link, DEFAULT_RULES).ok).toBe(true);
    expect(isLinkAllowed(link, { ...DEFAULT_RULES, regions: ['lead'] }).ok).toBe(false);
    expect(isLinkAllowed(link, { ...DEFAULT_RULES, firstLinks: 3 }).ok).toBe(false);
    expect(isLinkAllowed(link, { ...DEFAULT_RULES, firstLinks: 5 }).ok).toBe(true);
    expect(isLinkAllowed(link, { ...DEFAULT_RULES, bannedTitles: ['france'] }).ok).toBe(false);
  });
});
