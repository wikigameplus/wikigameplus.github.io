import { useEffect, useId, useMemo, useState } from 'react';
import { fetchBoardResults, type BoardResult } from '../lib/firebase/boards';
import { firebaseConfigured } from '../lib/firebase/client';
import { dailyScore, densityCurve, percentileOf } from '../lib/score';
import type { Analysis, Game } from '../types';

const W = 400;
const H = 130;
const BASE = 112;
const PEAK = 92;

interface CurveProps {
  /** Other players' scores (0–100). */
  crowd: number[];
  mine: number;
}

/** Smoothed distribution of everyone's scores with your position marked. */
export function ScoreCurve({ crowd, mine }: CurveProps) {
  const id = useId();
  const enough = crowd.length >= 2;
  const ys = useMemo(() => densityCurve(enough ? [...crowd, mine] : []), [crowd, mine, enough]);
  const pts = ys.map((y, i) => [(i * W) / (ys.length - 1), BASE - y * PEAK] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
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

/** Sum of exact optimal segment lengths, else null. */
function optimalPar(analysis: Analysis | null): number | null {
  if (!analysis?.optimal.length || analysis.optimal.some((o) => o.d.min !== o.d.max)) return null;
  return analysis.optimal.reduce((s, o) => s + o.d.max, 0);
}

/** Your daily score, percentile and the crowd curve for a finished board game. */
export function DailyScore({ game, analysis }: { game: Game; analysis: Analysis | null }) {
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
  const par = optimalPar(analysis) ?? (winnerClicks.length ? Math.min(...winnerClicks) : null);
  const mine = dailyScore({ status: game.status, clicks: game.moves.length, timeMs: game.activeMs }, par);
  const crowd = others.map((r) => dailyScore(r, par));
  const beat = percentileOf(crowd, mine);

  return (
    <div className="daily-score">
      <div className="daily-score-head">
        <span className="daily-score-value">{mine}</span>
        <span className="daily-score-max">/100</span>
        <span className="spacer" />
        <span className="daily-score-rank">
          {results === null
            ? 'loading the crowd…'
            : crowd.length
              ? `better than ${Math.round(beat * 100)}% of ${crowd.length.toLocaleString()} player${crowd.length === 1 ? '' : 's'}`
              : firebaseConfigured
                ? 'you are the first today'
                : 'crowd curve needs online play'}
        </span>
      </div>
      <ScoreCurve crowd={crowd} mine={mine} />
      {results !== null && crowd.length < 2 && (
        <p className="daily-score-note">The curve fills in as more players finish today’s puzzle.</p>
      )}
    </div>
  );
}
