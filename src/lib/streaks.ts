import type { Game } from '../types';

export interface Streak {
  current: number;
  best: number;
  playedToday: boolean;
}

/** Fields a daily record needs; satisfied by local `Game`s and synced summaries alike. */
export type DailyRecord = Pick<Game, 'mode' | 'status'> & { boardId?: string | null };

const DAILY_BOARD = /^daily-(\d{4}-\d{2}-\d{2})$/;
const DAY_MS = 86_400_000;

/** UTC date key of a finished, ranked daily game (keyed by its board, so replays never count). */
export function dailyDateKey(g: DailyRecord): string | null {
  if (g.mode !== 'daily' || (g.status !== 'won' && g.status !== 'lost')) return null;
  return DAILY_BOARD.exec(g.boardId ?? '')?.[1] ?? null;
}

function dayNumber(dateKey: string): number {
  return Math.round(Date.parse(`${dateKey}T00:00:00Z`) / DAY_MS);
}

/**
 * Consecutive UTC days with a finished (won or lost) daily game. The current streak must
 * end today or yesterday; `best` is the longest run ever.
 */
export function computeStreak(games: DailyRecord[], now: Date = new Date()): Streak {
  const days = new Set<number>();
  for (const g of games) {
    const key = dailyDateKey(g);
    if (key) days.add(dayNumber(key));
  }
  const today = dayNumber(now.toISOString().slice(0, 10));
  const playedToday = days.has(today);

  let current = 0;
  for (let d = playedToday ? today : today - 1; days.has(d); d--) current++;

  let best = 0;
  for (const d of days) {
    if (days.has(d - 1)) continue;
    let len = 1;
    while (days.has(d + len)) len++;
    best = Math.max(best, len);
  }
  return { current, best, playedToday };
}
