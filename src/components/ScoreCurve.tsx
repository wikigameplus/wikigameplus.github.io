import { useEffect, useId, useMemo, useState } from 'react';
import { fetchBoardResults, type BoardResult } from '../lib/firebase/boards';
import { firebaseConfigured } from '../lib/firebase/client';
import { formatDuration } from '../lib/format';
import { dailyPuzzle } from '../lib/puzzles';
import type { Difficulty } from '../lib/rules';
import {
  bellHeight,
  bellPercentile,
  blendBell,
  DEFAULT_PAR,
  parOf,
  predictedBell,
  PRIOR_WEIGHT,
  runOfGame,
  scoreRun,
  type BellCurve,
  type ScoreBreakdown,
  type ScoreFactor,
} from '../lib/score';
import type { Analysis, Game } from '../types';
import { Icon } from './Icon';

const W = 400;
const H = 120;
const BASE = 100;
const PEAK = 80;

/** One smooth bell over the score range with your position marked. */
export function ScoreCurve({ curve, mine }: { curve: BellCurve; mine: number }) {
  const id = useId();
  const line = useMemo(
    () =>
      Array.from({ length: 101 }, (_, x) => `${x ? 'L' : 'M'}${((x * W) / 100).toFixed(1)},${(BASE - bellHeight(curve, x) * PEAK).toFixed(1)}`).join(''),
    [curve],
  );
  const mx = (mine / 100) * W;
  const my = BASE - bellHeight(curve, mine) * PEAK;

  return (
    <svg className="score-curve" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Score curve; you scored ${mine}`}>
      <defs>
        <linearGradient id={`${id}-stroke`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#ff4f8b" />
          <stop offset="0.5" stopColor="#ffb340" />
          <stop offset="1" stopColor="#3ee07a" />
        </linearGradient>
        <linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.2" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${id}-below`}>
          <rect x="0" y="0" width={mx} height={H} />
        </clipPath>
      </defs>
      <line x1="0" x2={W} y1={BASE} y2={BASE} stroke="currentColor" strokeOpacity="0.2" />
      {/* Shaded area = the players you beat */}
      <path d={`${line}L${W},${BASE}L0,${BASE}Z`} fill={`url(#${id}-fill)`} clipPath={`url(#${id}-below)`} />
      <path d={line} fill="none" stroke={`url(#${id}-stroke)`} strokeWidth="3" strokeLinecap="round" />
      <line x1={mx} x2={mx} y1={my} y2={BASE} stroke="currentColor" strokeDasharray="3 3" strokeOpacity="0.7" />
      <circle cx={mx} cy={my} r="6" fill="currentColor" />
      <circle cx={mx} cy={my} r="11" fill="none" stroke="currentColor" strokeOpacity="0.3" />
      <text x={Math.min(Math.max(mx, 16), W - 16)} y={Math.max(my - 16, 12)} textAnchor="middle" className="score-curve-you">
        you
      </text>
      <text x="0" y={H - 2} className="score-curve-axis">0</text>
      <text x={W} y={H - 2} textAnchor="end" className="score-curve-axis">100</text>
    </svg>
  );
}

const FACTOR_LABEL: Record<ScoreFactor, string> = {
  efficiency: 'efficiency',
  accuracy: 'move accuracy',
  speed: 'speed',
};

function factorDetail(key: ScoreFactor, game: Game, analysis: Analysis | null, par: number | null): string {
  switch (key) {
    case 'efficiency':
      return par === null
        ? 'needs the shortest path (open the analysis)'
        : `${game.moves.length} click${game.moves.length === 1 ? '' : 's'} vs ${par} optimal`;
    case 'accuracy':
      return analysis ? `${analysis.accuracy}% of moves well chosen` : 'graded in the analysis';
    case 'speed':
      return `${formatDuration(game.activeMs)} active time`;
  }
}

/** Overall score with the factors that make it up and the page-search penalty. */
export function GameScore({
  game,
  analysis,
  par,
  breakdown,
}: {
  game: Game;
  analysis: Analysis | null;
  par: number | null;
  breakdown?: ScoreBreakdown;
}) {
  const s = breakdown ?? scoreRun(runOfGame(game, analysis), par);
  return (
    <div className="game-score">
      <div className="game-score-head">
        <span className="game-score-value">{s.total}</span>
        <span className="game-score-max">/100</span>
        {s.provisional && (
          <span className="pill game-score-pill" title="Some factors are only known after the analysis">
            provisional
          </span>
        )}
      </div>
      {s.solved ? (
        <ul className="game-score-parts">
          {s.parts.map((p) => (
            <li key={p.key} className={p.value === null ? 'pending' : undefined}>
              <span className="game-score-label">{FACTOR_LABEL[p.key]}</span>
              <span className="game-score-bar" aria-hidden>
                <span style={{ width: `${Math.round((p.value ?? 0) * 100)}%` }} />
              </span>
              <span className="game-score-points">{p.value === null ? '—' : `+${Math.round(p.points)}`}</span>
              <span className="game-score-detail">{factorDetail(p.key, game, analysis, par)}</span>
            </li>
          ))}
          {s.findPages > 0 && (
            <li className="game-score-penalty">
              <span className="game-score-label">
                <Icon name="search" size={13} /> page search
              </span>
              <span className="game-score-bar" aria-hidden>
                <span style={{ width: `${Math.round((s.findPenalty * 100) / 0.3)}%` }} />
              </span>
              <span className="game-score-points">−{s.findPoints}</span>
              <span className="game-score-detail">
                used on {s.findPages} page{s.findPages === 1 ? '' : 's'} (−{Math.round(s.findPenalty * 100)}%)
              </span>
            </li>
          )}
        </ul>
      ) : (
        <p className="game-score-detail">Only solved runs score points.</p>
      )}
    </div>
  );
}

function runOfResult(r: BoardResult) {
  return { status: r.status, clicks: r.clicks, timeMs: r.timeMs, accuracy: r.accuracy, findPages: r.flags.findPages };
}

/** 0.734 → "73rd". */
function ordinalPct(fraction: number): string {
  const n = Math.min(99, Math.round(fraction * 100));
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

/**
 * Score for a game on a shared board (daily or seed): breakdown, percentile and one bell
 * curve. The curve starts as a prediction from the puzzle's difficulty and is pulled
 * toward real results as players finish; the prediction counts as PRIOR_WEIGHT players,
 * so a few early results can't reshape it. Par is the optimal path when known, else the
 * best solve on the board.
 */
export function BoardScore({ game, analysis }: { game: Game; analysis: Analysis | null }) {
  const [results, setResults] = useState<BoardResult[] | null>(firebaseConfigured ? null : []);

  useEffect(() => {
    if (!firebaseConfigured || !game.boardId) return;
    let live = true;
    fetchBoardResults(game.boardId)
      .then((r) => live && setResults(r))
      .catch((err: unknown) => {
        console.warn('Loading board results failed', err);
        if (live) setResults([]);
      });
    return () => {
      live = false;
    };
  }, [game.boardId]);

  const others = (results ?? []).filter((r) => r.gameId !== game.id);
  const winnerClicks = [
    ...(game.status === 'won' ? [game.moves.length] : []),
    ...others.filter((r) => r.status === 'won').map((r) => r.clicks),
  ];
  const par = parOf(analysis) ?? (winnerClicks.length ? Math.min(...winnerClicks) : null);
  const mine = scoreRun(runOfGame(game, analysis), par);

  const dateKey = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(game.boardId ?? '')?.[1];
  const band: Difficulty = dateKey ? dailyPuzzle(dateKey).band : 'medium';
  const prior = useMemo(() => predictedBell(par ?? DEFAULT_PAR[band], band, game.boardId ?? game.id), [par, band, game.boardId, game.id]);
  const curve = blendBell(prior, others.map((r) => scoreRun(runOfResult(r), par).total));
  const beat = bellPercentile(curve, mine.total);

  return (
    <div className="board-score">
      <GameScore game={game} analysis={analysis} par={par} breakdown={mine} />
      <div className="board-score-rank">
        <span className="board-score-pct">{ordinalPct(beat)}</span>
        <span>percentile · better than about {Math.round(beat * 100)}% of players</span>
      </div>
      <ScoreCurve curve={curve} mine={mine.total} />
      <p className="game-score-detail">
        {curve.players === 0
          ? `Predicted for this puzzle (${band}). ${
              results === null ? 'Loading players…' : firebaseConfigured ? 'It adjusts as players finish.' : 'Real players adjust it in online play.'
            }`
          : `Prediction adjusted by ${curve.players.toLocaleString()} player${curve.players === 1 ? '' : 's'}${
              curve.players < PRIOR_WEIGHT ? ' — it firms up as more finish' : ''
            }.`}{' '}
        About {Math.round(curve.dnf * 100)}% don’t finish.
      </p>
    </div>
  );
}
