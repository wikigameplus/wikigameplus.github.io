import { describe, expect, it } from 'vitest';
import { computeStreak, type DailyRecord } from './streaks';

const daily = (date: string, status: DailyRecord['status'] = 'won'): DailyRecord => ({
  mode: 'daily',
  status,
  boardId: `daily-${date}`,
});
const NOW = new Date('2026-12-11T15:00:00Z');

describe('computeStreak', () => {
  it('is empty without games', () => {
    expect(computeStreak([], NOW)).toEqual({ current: 0, best: 0, playedToday: false });
  });

  it('counts consecutive days ending today; losses count, duplicates do not', () => {
    const games = [daily('2026-12-09'), daily('2026-12-10', 'lost'), daily('2026-12-11'), daily('2026-12-11')];
    expect(computeStreak(games, NOW)).toEqual({ current: 3, best: 3, playedToday: true });
  });

  it('keeps a streak alive until today is over', () => {
    const games = [daily('2026-12-09'), daily('2026-12-10')];
    expect(computeStreak(games, NOW)).toEqual({ current: 2, best: 2, playedToday: false });
  });

  it('breaks after a missed day but remembers the best run', () => {
    const games = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-12-08', '2026-12-09'].map((d) =>
      daily(d),
    );
    expect(computeStreak(games, NOW)).toEqual({ current: 0, best: 4, playedToday: false });
  });

  it('uses UTC days across month and year boundaries', () => {
    const games = [daily('2026-12-31'), daily('2027-01-01')];
    expect(computeStreak(games, new Date('2027-01-01T23:59:59Z')).current).toBe(2);
    expect(computeStreak(games, new Date('2027-01-02T00:00:01Z'))).toEqual({ current: 2, best: 2, playedToday: false });
  });

  it('ignores unfinished games, other modes and unranked daily replays', () => {
    const games: DailyRecord[] = [
      daily('2026-12-11', 'playing'),
      daily('2026-12-10', 'abandoned'),
      { mode: 'standard', status: 'won', boardId: 'daily-2026-12-09' },
      { mode: 'daily', status: 'won' },
      { mode: 'daily', status: 'won', boardId: 'seed-abc' },
    ];
    expect(computeStreak(games, NOW)).toEqual({ current: 0, best: 0, playedToday: false });
  });
});
