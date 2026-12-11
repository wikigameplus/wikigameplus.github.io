import type { Analysis, Game, GameMode, Grade } from '../../types';
import { cached, db as localDb } from '../db';
import { normalizeTitle } from '../wiki/api';
import { ensureSignedIn, errorCode, firebaseConfigured, getFirestoreSdk } from './client';
import type { CrowdResult, ResultStatus } from './crowd';

export const MAX_PATH = 200;
export const MAX_NAME = 40;
const MAX_GRADES = 1000;

/** One-letter grade codes stored in `results.grades`. */
export const GRADE_CODE: Record<Grade, string> = {
  best: 'b',
  good: 'g',
  unclear: 'u',
  inaccuracy: 'i',
  mistake: 'm',
  blunder: 'x',
  'missed-win': 'w',
};

export interface ResultFlags {
  /** Tab was hidden at some point. */
  hidden: boolean;
  findUsed: boolean;
  /** Pages on which page search was used (scored as a penalty). */
  findPages: number;
  /** Find-in-page attempts while find was disabled. */
  findBlocked: number;
  /** Number of Back moves. */
  back: number;
}

/** `boards/{boardId}/results/{uid}` (createdAt converted to epoch ms). */
export interface BoardResult extends CrowdResult {
  gameId: string;
  name: string;
  mode: GameMode;
  start: string;
  target: string;
  flags: ResultFlags;
  grades: string | null;
  createdAt: number | null;
  v: number;
}

/** `users/{uid}/games/{gameId}` — synced summary for cross-device streaks. */
export interface GameSummary {
  id: string;
  mode: GameMode;
  boardId: string | null;
  start: string;
  target: string;
  status: ResultStatus;
  clicks: number;
  timeMs: number;
  endedAt: number | null;
  path: string[];
}

/** Keeps the first MAX_PATH - 1 titles and the final one, so the end page is always present. */
export function cappedPath(path: string[]): string[] {
  return path.length <= MAX_PATH ? path : [...path.slice(0, MAX_PATH - 1), path[path.length - 1]];
}

/**
 * Client-side hop check: every non-Back move must leave from the page the player was on
 * and land on the clicked link's article (link titles may be redirects or carry a
 * #fragment; redirect links can only be resolved online, so they are trusted).
 */
export function hopsValid(game: Game): boolean {
  const stack: string[] = [game.path[0]];
  for (const m of game.moves) {
    if (m.from !== stack[stack.length - 1]) return false;
    if (m.viaBack) {
      if (stack.length < 2 || stack[stack.length - 2] !== m.to) return false;
      stack.pop();
      continue;
    }
    const link = m.linkIndex === null ? undefined : game.pages[m.from]?.links[m.linkIndex];
    if (!link) return false;
    const linked = normalizeTitle(link.title.split('#')[0]);
    if (linked !== normalizeTitle(m.to) && !link.redirect) return false;
    stack.push(m.to);
  }
  return true;
}

function flagsOf(game: Game): ResultFlags {
  return {
    hidden: game.moves.some((m) => m.hidden),
    findUsed: game.moves.some((m) => m.findUsed),
    findPages: game.moves.filter((m) => m.findUsed).length,
    findBlocked: game.moves.reduce((s, m) => s + m.findBlocked, 0),
    back: game.moves.filter((m) => m.viaBack).length,
  };
}

/** Sum of exact segment optima, null when any segment is unknown or inexact. */
export function optimalClicks(analysis: Analysis): number | null {
  let sum = 0;
  for (const seg of analysis.optimal) {
    if (seg.d.min !== seg.d.max || !Number.isFinite(seg.d.max)) return null;
    sum += seg.d.max;
  }
  return analysis.optimal.length ? sum : null;
}

function analysisFields(analysis: Analysis) {
  return {
    accuracy: Math.min(100, Math.max(0, Math.round(analysis.accuracy * 10) / 10)),
    optimal: optimalClicks(analysis),
    grades: analysis.moves.map((m) => GRADE_CODE[m.grade]).join('').slice(0, MAX_GRADES),
  };
}

function isSubmittable(game: Game): game is Game & { boardId: string; status: ResultStatus } {
  return firebaseConfigured && Boolean(game.boardId) && game.status !== 'playing';
}

const boardCacheKey = (boardId: string) => `fb:board:${boardId}:`;

/** Drops every cached result list of a board so the next read sees fresh data. */
function invalidateBoard(boardId: string): Promise<number> {
  return localDb.cache.where('key').startsWith(boardCacheKey(boardId)).delete();
}

/**
 * Publishes the result of a finished board game once per user and board. Never
 * overwrites: the create is done in a transaction (server-side "must not exist"
 * precondition), and an existing result is left untouched. Also syncs the game summary
 * under `users/{uid}/games`. Failures are logged, never thrown.
 */
export async function submitResult(game: Game): Promise<void> {
  if (!isSubmittable(game)) return;
  try {
    const user = await ensureSignedIn();
    if (!user) return;
    const { db, fs } = await getFirestoreSdk();
    const resultRef = fs.doc(db, 'boards', game.boardId, 'results', user.uid);
    const path = cappedPath(game.path);
    const clicks = game.moves.length;
    const timeMs = Math.max(0, Math.round(game.activeMs));

    const created = await fs.runTransaction(db, async (tx) => {
      const snap = await tx.get(resultRef);
      if (snap.exists()) return false;
      tx.set(resultRef, {
        uid: user.uid,
        gameId: game.id,
        name: (user.displayName ?? '').slice(0, MAX_NAME) || 'Anonymous',
        mode: game.mode,
        start: game.puzzle.start,
        target: game.puzzle.target,
        status: game.status,
        clicks,
        timeMs,
        path,
        flags: flagsOf(game),
        valid: hopsValid(game),
        accuracy: null,
        optimal: null,
        grades: null,
        createdAt: fs.serverTimestamp(),
        v: 1,
      });
      return true;
    });
    if (created) await invalidateBoard(game.boardId);

    await fs.setDoc(fs.doc(db, 'users', user.uid, 'games', game.id), {
      mode: game.mode,
      boardId: game.boardId,
      start: game.puzzle.start,
      target: game.puzzle.target,
      status: game.status,
      clicks,
      timeMs,
      endedAt: game.endedAt,
      path,
    } satisfies Omit<GameSummary, 'id'>);
  } catch (err) {
    console.warn('Could not submit board result', errorCode(err) ?? err);
  }
}

/**
 * Attaches analysis numbers (accuracy, optimal clicks, grade string) to the user's board
 * result, once: only while the stored result belongs to this game and has no accuracy yet.
 */
export async function updateResultAnalysis(game: Game, analysis: Analysis): Promise<void> {
  if (!isSubmittable(game)) return;
  try {
    const user = await ensureSignedIn();
    if (!user) return;
    const { db, fs } = await getFirestoreSdk();
    const ref = fs.doc(db, 'boards', game.boardId, 'results', user.uid);
    const updated = await fs.runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.data();
      if (!data || data.gameId !== game.id || data.accuracy !== null) return false;
      tx.update(ref, analysisFields(analysis));
      return true;
    });
    if (updated) await invalidateBoard(game.boardId);
  } catch (err) {
    console.warn('Could not attach analysis to board result', errorCode(err) ?? err);
  }
}

// ---------- Reading ----------

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

const STATUSES: readonly string[] = ['won', 'lost', 'abandoned'] satisfies ResultStatus[];
const MODES: readonly string[] = ['standard', 'daily', 'challenge', 'custom', 'race'] satisfies GameMode[];

function statusOf(v: unknown): ResultStatus | null {
  return typeof v === 'string' && STATUSES.includes(v) ? (v as ResultStatus) : null;
}

function modeOf(v: unknown): GameMode {
  return typeof v === 'string' && MODES.includes(v) ? (v as GameMode) : 'custom';
}

interface TimestampLike {
  toMillis(): number;
}

function millis(v: unknown): number | null {
  if (v && typeof v === 'object' && 'toMillis' in v && typeof v.toMillis === 'function') {
    return (v as TimestampLike).toMillis();
  }
  return num(v);
}

function parseResult(id: string, d: Record<string, unknown>): BoardResult | null {
  const status = statusOf(d.status);
  const path = strList(d.path);
  if (!status || !path.length) return null;
  const f = d.flags && typeof d.flags === 'object' ? (d.flags as Record<string, unknown>) : {};
  return {
    uid: id,
    gameId: str(d.gameId),
    name: str(d.name, 'Anonymous') || 'Anonymous',
    mode: modeOf(d.mode),
    start: str(d.start, path[0]),
    target: str(d.target),
    status,
    clicks: num(d.clicks) ?? path.length - 1,
    timeMs: num(d.timeMs) ?? 0,
    path,
    flags: {
      hidden: f.hidden === true,
      findUsed: f.findUsed === true,
      findPages: num(f.findPages) ?? (f.findUsed === true ? 1 : 0),
      findBlocked: num(f.findBlocked) ?? 0,
      back: num(f.back) ?? 0,
    },
    valid: d.valid === true,
    accuracy: num(d.accuracy),
    optimal: num(d.optimal),
    grades: typeof d.grades === 'string' ? d.grades : null,
    createdAt: millis(d.createdAt),
    v: num(d.v) ?? 1,
  };
}

/**
 * Up to `max` results of a board. Cached locally for a few minutes (an hour for past
 * dailies, which barely change) to stay well inside the free Firestore read quota.
 */
export async function fetchBoardResults(boardId: string, max = 1000): Promise<BoardResult[]> {
  if (!firebaseConfigured) return [];
  const pastDaily = /^daily-\d{4}-\d{2}-\d{2}$/.test(boardId) && boardId.slice(6) < new Date().toISOString().slice(0, 10);
  const ttl = (pastDaily ? 60 : 3) * 60 * 1000;
  return cached(`${boardCacheKey(boardId)}${max}`, ttl, async () => {
    const { db, fs } = await getFirestoreSdk();
    const snap = await fs.getDocs(fs.query(fs.collection(db, 'boards', boardId, 'results'), fs.limit(max)));
    return snap.docs.flatMap((doc) => parseResult(doc.id, doc.data()) ?? []);
  });
}

/** The signed-in user's synced daily game summaries (empty when unconfigured/offline). */
export async function fetchMyDailySummaries(): Promise<GameSummary[]> {
  if (!firebaseConfigured) return [];
  const user = await ensureSignedIn();
  if (!user) return [];
  const { db, fs } = await getFirestoreSdk();
  const snap = await fs.getDocs(
    fs.query(fs.collection(db, 'users', user.uid, 'games'), fs.where('mode', '==', 'daily'), fs.limit(1000)),
  );
  return snap.docs.flatMap((doc) => {
    const d = doc.data();
    const status = statusOf(d.status);
    if (!status) return [];
    return [
      {
        id: doc.id,
        mode: modeOf(d.mode),
        boardId: typeof d.boardId === 'string' ? d.boardId : null,
        start: str(d.start),
        target: str(d.target),
        status,
        clicks: num(d.clicks) ?? 0,
        timeMs: num(d.timeMs) ?? 0,
        endedAt: num(d.endedAt),
        path: strList(d.path),
      },
    ];
  });
}

/** Saves the public display name to the user's profile doc (`users/{uid}`). */
export async function saveProfileName(uid: string, displayName: string): Promise<void> {
  const { db, fs } = await getFirestoreSdk();
  await fs.setDoc(fs.doc(db, 'users', uid), { displayName, updatedAt: fs.serverTimestamp() });
}
