import Dexie, { type Table } from 'dexie';
import type { Analysis, Game } from '../types';

interface CacheRow {
  key: string;
  value: unknown;
  ts: number;
}

class WikiGameDb extends Dexie {
  games!: Table<Game, string>;
  analyses!: Table<Analysis, string>;
  cache!: Table<CacheRow, string>;

  constructor() {
    super('wikigameplus');
    this.version(1).stores({
      games: 'id, startedAt, mode, boardId',
      analyses: 'gameId',
      cache: 'key, ts',
    });
  }
}

export const db = new WikiGameDb();

/** Returns the cached value for `key` if younger than `ttlMs`, else computes and stores it. */
export async function cached<T>(key: string, ttlMs: number, compute: () => Promise<T>): Promise<T> {
  const row = await db.cache.get(key);
  if (row && Date.now() - row.ts < ttlMs) return row.value as T;
  const value = await compute();
  await db.cache.put({ key, value, ts: Date.now() });
  return value;
}

export const DAY = 24 * 60 * 60 * 1000;
