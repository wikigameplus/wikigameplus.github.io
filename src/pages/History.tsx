import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { db } from '../lib/db';
import { formatDate, formatDuration, formatPct } from '../lib/format';
import { CHALLENGES } from '../lib/rules';
import type { GameMeta } from '../store/game';
import { finalScore } from '../lib/score';
import type { Analysis, Game, GameMode, GameStatus } from '../types';
import '../styles/pages.css';

const MODE_LABEL: Record<GameMode, string> = {
  standard: 'Standard',
  daily: 'Daily',
  challenge: 'Challenge',
  custom: 'Custom',
  race: 'Multiplayer',
};

const STATUS_LABEL: Record<GameStatus, string> = {
  won: 'Won',
  lost: 'Lost',
  abandoned: 'Gave up',
  playing: 'Unfinished',
};

/** "Daily · 2026-12-11", "Challenge · No Return", "Standard"… */
export function modeLabel(game: Game): string {
  if (game.mode === 'challenge') {
    const preset = CHALLENGES.find((c) => c.id === game.challengeId);
    return preset ? preset.name : 'Challenge';
  }
  if (game.mode === 'daily' && game.boardId?.startsWith('daily-')) return `Daily · ${game.boardId.slice(6)}`;
  if (game.mode === 'daily') return 'Daily (replay)';
  return MODE_LABEL[game.mode];
}

export function StatusPill({ game }: { game: Game }) {
  return (
    <span className={`pill status-${game.status}`} title={game.lostReason}>
      {STATUS_LABEL[game.status]}
    </span>
  );
}

/** Every stored analysis by game id. */
async function loadAnalyses(): Promise<Map<string, Analysis>> {
  const out = new Map<string, Analysis>();
  await db.analyses.each((a) => {
    out.set(a.gameId, a);
  });
  return out;
}

type ModeFilter = GameMode | 'all';
type StatusFilter = GameStatus | 'all';

export function History() {
  const navigate = useNavigate();
  const [games, setGames] = useState<Game[] | null>(null);
  const [analyses, setAnalyses] = useState<Map<string, Analysis>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<ModeFilter>('all');
  const [status, setStatus] = useState<StatusFilter>('all');

  useEffect(() => {
    let live = true;
    Promise.all([db.games.orderBy('startedAt').reverse().toArray(), loadAnalyses()]).then(
      ([g, byId]) => {
        if (!live) return;
        setGames(g);
        setAnalyses(byId);
      },
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, []);

  const shown = useMemo(
    () => (games ?? []).filter((g) => (mode === 'all' || g.mode === mode) && (status === 'all' || g.status === status)),
    [games, mode, status],
  );

  const stats = useMemo(() => {
    const finished = shown.filter((g) => g.status !== 'playing');
    const wins = shown.filter((g) => g.status === 'won');
    const accs = shown.flatMap((g) => analyses.get(g.id)?.accuracy ?? []);
    const scores = shown.flatMap((g) => finalScore(g, analyses.get(g.id) ?? null) ?? []);
    return {
      games: shown.length,
      winRate: finished.length ? wins.length / finished.length : null,
      avgClicks: wins.length ? wins.reduce((s, g) => s + g.moves.length, 0) / wins.length : null,
      avgAccuracy: accs.length ? accs.reduce((s, a) => s + a, 0) / accs.length : null,
      avgScore: scores.length ? scores.reduce((s, a) => s + a, 0) / scores.length : null,
      analyzed: accs.length,
    };
  }, [shown, analyses]);

  const replay = (game: Game) => {
    // No boardId: replays are never ranked (dailies included).
    const meta: GameMeta = { mode: game.mode, challengeId: game.challengeId };
    navigate('/play', { state: { puzzle: game.puzzle, meta } });
  };

  const remove = async (game: Game) => {
    if (!confirm(`Delete the game ${game.puzzle.start} → ${game.puzzle.target} and its analysis?`)) return;
    try {
      await db.transaction('rw', db.games, db.analyses, async () => {
        await db.games.delete(game.id);
        await db.analyses.delete(game.id);
      });
      setGames((gs) => gs?.filter((g) => g.id !== game.id) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="page history-page">
      <h1>History</h1>
      {error && <p className="error">{error}</p>}
      {games === null ? (
        !error && <span className="spinner" aria-label="Loading" />
      ) : games.length === 0 ? (
        <div className="card empty">
          <p>No games yet. Everything you play is stored on this device and can be analysed move by move.</p>
          <div className="row">
            <Link className="btn btn-primary" to="/daily">
              Play the daily
            </Link>
            <Link className="btn" to="/play?mode=standard&difficulty=easy">
              Quick game
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="card stat-row">
            <div className="stat">
              <span className="value">{stats.games}</span>
              <span className="label">Games</span>
            </div>
            <div className="stat">
              <span className="value">{formatPct(stats.winRate)}</span>
              <span className="label">Win rate</span>
            </div>
            <div className="stat">
              <span className="value">{stats.avgClicks === null ? '—' : stats.avgClicks.toFixed(1)}</span>
              <span className="label">Avg clicks (wins)</span>
            </div>
            <div className="stat" title={`${stats.analyzed} analysed game${stats.analyzed === 1 ? '' : 's'}`}>
              <span className="value">{stats.avgAccuracy === null ? '—' : `${Math.round(stats.avgAccuracy)}%`}</span>
              <span className="label">Avg accuracy</span>
            </div>
            <div className="stat" title="Overall score: efficiency, move accuracy and speed, minus page search">
              <span className="value">{stats.avgScore === null ? '—' : Math.round(stats.avgScore)}</span>
              <span className="label">Avg score</span>
            </div>
          </div>

          <div className="row filters">
            <label>
              <span className="muted small">Mode </span>
              <select value={mode} onChange={(e) => setMode(e.target.value as ModeFilter)}>
                <option value="all">All modes</option>
                {(Object.keys(MODE_LABEL) as GameMode[]).map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABEL[m]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="muted small">Result </span>
              <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
                <option value="all">All results</option>
                {(Object.keys(STATUS_LABEL) as GameStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </label>
            <span className="spacer" />
            <span className="muted small">
              {shown.length} of {games.length}
            </span>
          </div>

          {shown.length === 0 ? (
            <p className="muted">No games match these filters.</p>
          ) : (
            <table className="history-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Mode</th>
                  <th>Route</th>
                  <th>Result</th>
                  <th className="num">Clicks</th>
                  <th className="num">Time</th>
                  <th className="num">Accuracy</th>
                  <th className="num">Score</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((g) => {
                  const analysis = analyses.get(g.id) ?? null;
                  const acc = analysis?.accuracy;
                  const score = finalScore(g, analysis);
                  return (
                    <tr key={g.id}>
                      <td data-label="Date" className="nowrap">
                        {formatDate(g.startedAt)}
                      </td>
                      <td data-label="Mode">{modeLabel(g)}</td>
                      <td data-label="Route" className="route-cell">
                        {g.puzzle.start} → <strong>{g.puzzle.target}</strong>
                      </td>
                      <td data-label="Result">
                        <StatusPill game={g} />
                      </td>
                      <td data-label="Clicks" className="num">
                        {g.moves.length}
                      </td>
                      <td data-label="Time" className="num">
                        {formatDuration(g.activeMs)}
                      </td>
                      <td data-label="Accuracy" className="num">
                        {acc === undefined ? '—' : `${Math.round(acc)}%`}
                      </td>
                      <td data-label="Score" className="num" title="Overall score (after analysis)">
                        {score ?? '—'}
                      </td>
                      <td className="actions">
                        <Link className="btn btn-sm" to={`/analysis/${g.id}`}>
                          Analyze
                        </Link>
                        <button type="button" className="btn btn-sm" onClick={() => replay(g)} title="Play the same puzzle again (unranked)">
                          Replay
                        </button>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => remove(g)} aria-label="Delete game">
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
