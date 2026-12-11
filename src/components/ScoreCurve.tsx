import { useEffect, useId, useMemo, useState } from 'react';
import { fetchBoardResults, type BoardResult } from '../lib/firebase/boards';
import { firebaseConfigured } from '../lib/firebase/client';
import { formatDuration } from '../lib/format';
import { dailyPuzzle } from '../lib/puzzles';
import type { Difficulty } from '../lib/rules';
import {
  DEFAULT_PAR,
  densityCurve,
  parOf,
  predictedScores,
  percentileOf,
  runOfGame,
  scoreRun,
  type ScoreBreakdown,
  type ScoreFactor,
} from '../lib/score';
import type { Analysis, Game } from '../types';
import { Icon } from './Icon';

const W = 400;
const H = 130;
const BASE = 112;
const PEAK = 92;

interface CurveProps {
  /** Scores drawn as the main curve (0–100). */
  scores: number[];
  /** Optional second distribution drawn dashed (the prediction, once real data exists). */
  dashed?: number[];
  mine: number;
}

function curvePath(ys: number[]): string {
  return ys
    .map((y, i) => `${i ? 'L' : 'M'}${((i * W) / (ys.length - 1)).toFixed(1)},${(BASE - y * PEAK).toFixed(1)}`)
    .join('');
}

/** Smoothed distribution of solved scores with your position marked (unsolved runs sit at 0, off-curve). */
export function ScoreCurve({ scores, dashed, mine }: CurveProps) {
  const id = useId();
  const solved = useMemo(() => scores.filter((s) => s > 0), [scores]);
  const enough = solved.length >= 2;
  const ys = useMemo(() => densityCurve(enough ? solved : []), [solved, enough]);
  const dashedLine = useMemo(() => (dashed ? curvePath(densityCurve(dashed.filter((s) => s > 0))) : null), [dashed]);
  const line = curvePath(ys);
  const mx = (mine / 100) * W;
  const my = enough ? BASE - ys[Math.round(mine)] * PEAK : BASE;

  return (
    <svg className="score-curve" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Score distribution; you scored ${mine}`}>
      <defs>
        <linearGradient id={`${id}-stroke`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#ff4f8b" />
          <stop offset="0.35" stopColor="#ffb340" />
          <stop offset="0.65" stopColor="#3ee07a" />
          <stop offset="1" stopColor="#4f8cff" />
        </linearGradient>
        <linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <line x1="0" x2={W} y1={BASE} y2={BASE} stroke="currentColor" strokeOpacity="0.2" />
      {enough && (
        <>
          <path d={`${line}L${W},${BASE}L0,${BASE}Z`} fill={`url(#${id}-fill)`} />
          <path d={line} fill="none" stroke={`url(#${id}-stroke)`} strokeWidth="3" strokeLinecap="round" />
        </>
      )}
      {dashedLine && (
        <path d={dashedLine} fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" strokeDasharray="4 4" />
      )}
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
      return par === null ? 'needs the shortest path (open the analysis)' : `${game.moves.length} click${game.moves.length === 1 ? '' : 's'} vs ${par} optimal`;
    case 'accuracy':
      return analysis ? `${analysis.accuracy}% of moves well chosen` : 'graded in the analysis';
    case 'speed':
      return `${formatDuration(game.activeMs)} active time`;
  }
}

/** Overall score with the factors that make it up and the page-search penalty. */
export function GameScore({ game, analysis, par, breakdown }: { game: Game; analysis: Analysis | null; par: number | null; breakdown?: ScoreBreakdown }) {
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
                <span style={{ width: `${Math.round(s.findPenalty * 100 / 0.3)}%` }} />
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
  return {
    status: r.status,
    clicks: r.clicks,
    timeMs: r.timeMs,
    accuracy: r.accuracy,
    findPages: r.flags.findPages,
  };
}

/**
 * Score for a game on a shared board (daily or seed): breakdown, your percentile and the
 * distribution curve. Until enough real players have finished, the curve and percentile
 * come from a predicted distribution for the puzzle; afterwards the prediction stays as a
 * dashed line. Par is the optimal path when known, else the best solve on the board.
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
  const crowd = others.map((r) => scoreRun(runOfResult(r), par).total);

  const dateKey = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(game.boardId ?? '')?.[1];
  const band: Difficulty = dateKey ? dailyPuzzle(dateKey).band : 'medium';
  const predicted = useMemo(
    () => predictedScores(par ?? DEFAULT_PAR[band], band, game.boardId ?? game.id),
    [par, band, game.boardId, game.id],
  );
  const real = crowd.length >= MIN_REAL_PLAYERS;
  const basis = real ? crowd : predicted;
  const beat = percentileOf(basis, mine.total);
  const dnf = basis.filter((s) => s === 0).length / Math.max(1, basis.length);

  return (
    <div className="board-score">
      <GameScore game={game} analysis={analysis} par={par} breakdown={mine} />
      <div className="board-score-rank">
        <span className="board-score-pct">{ordinalPct(beat)}</span>
        <span>
          {real
            ? `percentile · better than ${Math.round(beat * 100)}% of ${crowd.length.toLocaleString()} players`
            : `predicted percentile · better than ~${Math.round(beat * 100)}% of players`}
        </span>
      </div>
      <ScoreCurve scores={basis} dashed={real ? predicted : undefined} mine={mine.total} />
      <p className="game-score-detail">
        {real
          ? `Solid: ${crowd.length.toLocaleString()} real players · dashed: predicted · ${Math.round(dnf * 100)}% didn’t finish.`
          : `Predicted from the puzzle’s difficulty (${band}, par ${par ?? `~${DEFAULT_PAR[band]}`}): ${Math.round(dnf * 100)}% expected not to finish. ${
              results === null
                ? 'Loading real players…'
                : crowd.length
                  ? `${crowd.length} real player${crowd.length === 1 ? '' : 's'} so far — the real curve takes over at ${MIN_REAL_PLAYERS}.`
                  : firebaseConfigured
                    ? 'The real curve takes over as players finish.'
                    : 'Real curves need online play.'
            }`}
      </p>
    </div>
  );
}

/** Real players needed before the measured curve replaces the prediction. */
const MIN_REAL_PLAYERS = 10;

/** 0.734 → "73rd". */
function ordinalPct(fraction: number): string {
  const n = Math.min(99, Math.round(fraction * 100));
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}
