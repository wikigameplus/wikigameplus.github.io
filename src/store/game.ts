import { create } from 'zustand';
import { quickDistance } from '../lib/analysis/graph';
import { db } from '../lib/db';
import { bannedLanding, isLinkAllowed } from '../lib/rules';
import { parsePage, resolveTitles } from '../lib/wiki/api';
import { processArticle } from '../lib/wiki/article';
import type { Dist, Game, GameMode, Move, PageRecord, ProcessedArticle, Puzzle } from '../types';

export interface GameMeta {
  mode: GameMode;
  challengeId?: string;
  boardId?: string;
  roomId?: string;
  round?: number;
}

/** Telemetry for the page currently on screen. */
interface PageTelemetry {
  shownAt: number;
  firstScrollAt: number | null;
  scrollMax: number;
  findUsed: boolean;
  findBlocked: number;
  hidden: boolean;
}

interface GameState {
  game: Game | null;
  page: ProcessedArticle | null;
  loading: boolean;
  /** Title of the article being loaded after a click (shown immediately). */
  pendingTitle: string | null;
  error: string | null;
  /** Transient message (rule violations, warnings). */
  notice: string | null;
  /** Index into goals = [...checkpoints, target]. */
  goalIdx: number;
  /** Page history for Back. */
  stack: string[];
  tel: PageTelemetry;
  /** Live distance of the current page to the current goal (hints mode). */
  hint: Dist | null;

  start(puzzle: Puzzle, meta: GameMeta): Promise<void>;
  clickLink(index: number, posPct: number | null, linkPos: number[]): Promise<void>;
  goBack(linkPos: number[]): Promise<void>;
  giveUp(): void;
  checkTime(): void;
  noteScroll(depth: number): void;
  noteFind(): void;
  noteFindBlocked(): void;
  noteHidden(): void;
  setNotice(notice: string | null): void;
  reset(): void;
  /** Continue an unfinished game saved on this device (e.g. after a reload). */
  resume(saved: Game): Promise<void>;
  /** Persist elapsed time now (page is being hidden or unloaded). */
  checkpoint(): void;
}

const MAX_CACHED_ARTICLES = 60;
const MAX_PREFETCHES = 3;

/** Article loads by requested title (and canonical title once known), shared by clicks and prefetches. */
const articles = new Map<string, Promise<ProcessedArticle>>();
let prefetching = 0;

function remember(key: string, p: Promise<ProcessedArticle>) {
  articles.delete(key);
  articles.set(key, p);
  while (articles.size > MAX_CACHED_ARTICLES) articles.delete(articles.keys().next().value!);
}

function loadArticle(title: string): Promise<ProcessedArticle> {
  const hit = articles.get(title);
  if (hit) return hit;
  const p = parsePage(title, { urgent: true }).then(processArticle);
  remember(title, p);
  p.then(
    (a) => a.title !== title && remember(a.title, p),
    () => articles.delete(title),
  );
  return p;
}

/** Starts loading a link the player is about to click (hover intent, touch, focus). */
export function prefetchArticle(title: string): void {
  if (articles.has(title) || prefetching >= MAX_PREFETCHES) return;
  prefetching++;
  loadArticle(title)
    .catch(() => undefined) // a failed prefetch is retried by the real click
    .finally(() => prefetching--);
}

const freshTelemetry = (): PageTelemetry => ({
  shownAt: performance.now(),
  firstScrollAt: null,
  scrollMax: 0,
  findUsed: false,
  findBlocked: 0,
  hidden: document.visibilityState === 'hidden',
});

export function goalsOf(puzzle: Puzzle): string[] {
  return [...puzzle.rules.checkpoints, puzzle.target];
}

export function elapsedMs(state: Pick<GameState, 'game' | 'loading' | 'tel'>): number {
  const g = state.game;
  if (!g) return 0;
  if (g.status !== 'playing' || state.loading) return g.activeMs;
  return g.activeMs + (performance.now() - state.tel.shownAt);
}

function saveGame(game: Game) {
  void db.games.put(game);
}

let hintAbort: AbortController | null = null;

export const useGame = create<GameState>()((set, get) => {
  /** Shared move logic for link clicks and Back. */
  async function navigate(
    toTitle: string,
    move: Pick<Move, 'linkIndex' | 'viaBack' | 'linkRegion' | 'linkSection' | 'linkPosPct' | 'anchorText'>,
    linkPos: number[],
  ) {
    const { game, page, tel } = get();
    if (!game || !page || game.status !== 'playing' || get().loading) return;
    const now = performance.now();
    const dwell = now - tel.shownAt;
    const activeMs = game.activeMs + dwell;
    const fromRecord = game.pages[page.title];
    if (fromRecord) fromRecord.linkPos = linkPos;
    set({ loading: true, pendingTitle: toTitle, error: null, notice: null, game: { ...game, activeMs } });

    let next: ProcessedArticle;
    try {
      next = await loadArticle(toTitle);
    } catch (err) {
      set({
        loading: false,
        pendingTitle: null,
        error: `Could not load "${toTitle}": ${err instanceof Error ? err.message : String(err)}`,
        tel: { ...get().tel, shownAt: performance.now() },
      });
      return;
    }
    const loadMs = performance.now() - now;
    const g = get().game!;
    const m: Move = {
      i: g.moves.length,
      from: page.title,
      to: next.title,
      ...move,
      t: activeMs,
      dwellMs: dwell,
      loadMs,
      scrollMax: tel.scrollMax,
      firstScrollMs: tel.firstScrollAt === null ? null : tel.firstScrollAt - tel.shownAt,
      findUsed: tel.findUsed,
      findBlocked: tel.findBlocked,
      hidden: tel.hidden,
    };
    const pages = { ...g.pages };
    if (!pages[next.title]) {
      pages[next.title] = { title: next.title, revId: next.revId, categories: next.categories, links: next.links };
    }
    const updated: Game = { ...g, moves: [...g.moves, m], path: [...g.path, next.title], pages };
    const stack = move.viaBack ? get().stack.slice(0, -1) : [...get().stack, next.title];
    const clicks = updated.moves.length;
    const rules = g.puzzle.rules;
    const goals = goalsOf(g.puzzle);
    let goalIdx = get().goalIdx;
    let notice: string | null = null;

    const banned = bannedLanding(next.title, next.categories, rules);
    if (banned) {
      Object.assign(updated, { status: 'lost', lostReason: banned, endedAt: Date.now() });
    } else if (next.title === goals[goalIdx]) {
      const isTarget = goalIdx === goals.length - 1;
      if (!isTarget) {
        goalIdx++;
        updated.checkpointsHit = goalIdx;
        notice = `Checkpoint reached! Next: ${goals[goalIdx]}`;
      } else if (rules.exactClicks !== null && clicks !== rules.exactClicks) {
        notice = `Too early — the target only counts on click ${rules.exactClicks}.`;
      } else {
        Object.assign(updated, { status: 'won', endedAt: Date.now() });
      }
    }
    if (updated.status === 'playing') {
      if (rules.exactClicks !== null && clicks >= rules.exactClicks) {
        Object.assign(updated, { status: 'lost', lostReason: `Not on the target at click ${rules.exactClicks}`, endedAt: Date.now() });
      } else if (rules.clickLimit !== null && clicks >= rules.clickLimit) {
        Object.assign(updated, { status: 'lost', lostReason: 'Out of clicks', endedAt: Date.now() });
      }
    }
    set({ game: updated, page: next, loading: false, pendingTitle: null, stack, goalIdx, notice, tel: freshTelemetry(), hint: null });
    window.scrollTo({ top: 0 });
    saveGame(updated);
    refreshHint();
  }

  function refreshHint() {
    const { game, page, goalIdx } = get();
    hintAbort?.abort();
    if (!game || !page || !game.puzzle.rules.hints || game.status !== 'playing') return;
    hintAbort = new AbortController();
    const signal = hintAbort.signal;
    const record = game.pages[page.title];
    quickDistance(goalsOf(game.puzzle)[goalIdx], record, signal)
      .then((hint) => {
        if (!signal.aborted && get().page?.title === page.title) set({ hint });
      })
      .catch(() => {});
  }

  return {
    game: null,
    page: null,
    loading: false,
    pendingTitle: null,
    error: null,
    notice: null,
    goalIdx: 0,
    stack: [],
    tel: freshTelemetry(),
    hint: null,

    async start(puzzle, meta) {
      set({ loading: true, error: null, notice: null, game: null, page: null, hint: null });
      try {
        const firstLoad = loadArticle(puzzle.start); // usually already prefetched by the intro screen
        const canon = await resolveTitles([puzzle.start, puzzle.target, ...puzzle.rules.checkpoints]);
        const fix = (t: string) => {
          const c = canon.get(t);
          if (c === null) throw new Error(`"${t}" does not exist on Wikipedia`);
          return c ?? t;
        };
        const resolved: Puzzle = {
          start: fix(puzzle.start),
          target: fix(puzzle.target),
          rules: { ...puzzle.rules, checkpoints: puzzle.rules.checkpoints.map(fix) },
        };
        const first = await firstLoad;
        const record: PageRecord = { title: first.title, revId: first.revId, categories: first.categories, links: first.links };
        const game: Game = {
          id: crypto.randomUUID(),
          ...meta,
          puzzle: resolved,
          startedAt: Date.now(),
          endedAt: null,
          status: 'playing',
          activeMs: 0,
          path: [first.title],
          moves: [],
          pages: { [first.title]: record },
          checkpointsHit: 0,
        };
        set({ game, page: first, loading: false, stack: [first.title], goalIdx: 0, tel: freshTelemetry() });
        window.scrollTo({ top: 0 });
        saveGame(game);
        refreshHint();
      } catch (err) {
        set({ loading: false, error: err instanceof Error ? err.message : String(err) });
      }
    },

    async resume(saved) {
      set({ loading: true, error: null, notice: null, game: null, page: null, hint: null });
      try {
        const page = await loadArticle(saved.path[saved.path.length - 1]);
        const stack = [saved.path[0]];
        for (const m of saved.moves) {
          if (m.viaBack) stack.pop();
          else stack.push(m.to);
        }
        set({ game: saved, page, loading: false, stack, goalIdx: saved.checkpointsHit, tel: freshTelemetry() });
        window.scrollTo({ top: 0 });
        refreshHint();
      } catch (err) {
        set({ loading: false, error: err instanceof Error ? err.message : String(err) });
      }
    },

    checkpoint() {
      const state = get();
      if (state.game?.status !== 'playing') return;
      // Saved copy only: the in-memory activeMs must not absorb the current page's dwell twice.
      saveGame({ ...state.game, activeMs: elapsedMs(state) });
    },

    async clickLink(index, posPct, linkPos) {
      const { game, page } = get();
      if (!game || !page) return;
      const link = page.links[index];
      if (!link) return;
      const verdict = isLinkAllowed(link, game.puzzle.rules);
      if (!verdict.ok) {
        set({ notice: verdict.reason });
        return;
      }
      await navigate(
        link.title,
        {
          linkIndex: index,
          viaBack: false,
          linkRegion: link.region,
          linkSection: link.section,
          linkPosPct: posPct,
          anchorText: link.text,
        },
        linkPos,
      );
    },

    async goBack(linkPos) {
      const { game, stack } = get();
      if (!game?.puzzle.rules.back || stack.length < 2) return;
      await navigate(
        stack[stack.length - 2],
        { linkIndex: null, viaBack: true, linkRegion: null, linkSection: null, linkPosPct: null, anchorText: null },
        linkPos,
      );
    },

    giveUp() {
      const { game } = get();
      if (!game || game.status !== 'playing') return;
      const updated: Game = { ...game, activeMs: elapsedMs(get()), status: 'abandoned', endedAt: Date.now() };
      set({ game: updated });
      saveGame(updated);
    },

    checkTime() {
      const { game } = get();
      const limit = game?.puzzle.rules.timeLimitSec;
      if (!game || game.status !== 'playing' || !limit) return;
      const elapsed = elapsedMs(get());
      if (elapsed >= limit * 1000) {
        const updated: Game = { ...game, activeMs: limit * 1000, status: 'lost', lostReason: 'Time is up', endedAt: Date.now() };
        set({ game: updated });
        saveGame(updated);
      }
    },

    noteScroll(depth) {
      const tel = get().tel;
      if (depth <= tel.scrollMax && tel.firstScrollAt !== null) return;
      set({
        tel: {
          ...tel,
          scrollMax: Math.max(tel.scrollMax, depth),
          firstScrollAt: tel.firstScrollAt ?? performance.now(),
        },
      });
    },
    noteFind() {
      if (!get().tel.findUsed) set({ tel: { ...get().tel, findUsed: true } });
    },
    noteFindBlocked() {
      set({ tel: { ...get().tel, findBlocked: get().tel.findBlocked + 1 }, notice: 'Find-in-page is disabled in this mode.' });
    },
    noteHidden() {
      if (!get().tel.hidden) set({ tel: { ...get().tel, hidden: true } });
    },
    setNotice(notice) {
      set({ notice });
    },
    reset() {
      hintAbort?.abort();
      set({ game: null, page: null, loading: false, pendingTitle: null, error: null, notice: null, goalIdx: 0, stack: [], hint: null });
    },
  };
});
