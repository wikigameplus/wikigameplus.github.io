import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { Link, useNavigate } from 'react-router';
import { CrowdPanel } from '../components/CrowdPanel';
import { BoardScore } from '../components/ScoreCurve';
import { db } from '../lib/db';
import { fetchMyDailySummaries, submitResult, updateResultAnalysis, type GameSummary } from '../lib/firebase/boards';
import { firebaseConfigured } from '../lib/firebase/client';
import { useAuth } from '../lib/firebase/useAuth';
import { formatDuration } from '../lib/format';
import { dailyPuzzle, todayKey } from '../lib/puzzles';
import { describeRules } from '../lib/rules';
import { shareText } from '../lib/share';
import { computeStreak } from '../lib/streaks';
import { getSummaries, wikiUrl, type Summary } from '../lib/wiki/api';
import type { GameMeta } from '../store/game';
import '../styles/daily.css';
import type { Analysis, Game } from '../types';

const DAY_MS = 86_400_000;

function msToNextUtcMidnight(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - now;
}

function lastDays(today: string, n: number): string[] {
  const base = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: n }, (_, k) => new Date(base - k * DAY_MS).toISOString().slice(0, 10));
}

/** The attempt for a board: the first game started on it. */
function firstAttempt(games: Game[], boardId: string): Game | undefined {
  return games.filter((g) => g.boardId === boardId).sort((a, b) => a.startedAt - b.startedAt)[0];
}

const STATUS_LABEL: Record<Game['status'], string> = {
  won: 'Solved',
  lost: 'Lost',
  abandoned: 'Abandoned',
  playing: 'In progress',
};

function ArticleCard({ role, title, summary }: { role: string; title: string; summary: Summary | undefined }) {
  return (
    <div className="card daily-article">
      <div className="muted small">{role}</div>
      <div className="daily-article-body">
        {summary?.thumbnail && <img src={summary.thumbnail} alt="" loading="lazy" />}
        <div>
          <h3>
            <a href={wikiUrl(title)} target="_blank" rel="noreferrer">
              {title}
            </a>
          </h3>
          {summary?.description && <div className="muted small">{summary.description}</div>}
          {summary?.extract && <p className="daily-extract">{summary.extract}</p>}
        </div>
      </div>
    </div>
  );
}

function ShareBox({ game, analysis }: { game: Game; analysis: Analysis | null }) {
  const text = useMemo(() => shareText(game, analysis), [game, analysis]);
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const canShare = typeof navigator.share === 'function';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  };

  return (
    <div className="stack">
      <pre className="daily-share">{text}</pre>
      <div className="row">
        <button className="btn btn-primary" onClick={() => void copy()}>
          {copied === 'ok' ? 'Copied!' : 'Copy result'}
        </button>
        {canShare && (
          <button className="btn" onClick={() => void navigator.share({ text }).catch(() => undefined)}>
            Share…
          </button>
        )}
        {copied === 'fail' && <span className="error small">Clipboard unavailable — select the text above.</span>}
      </div>
    </div>
  );
}

export function Daily() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [now, setNow] = useState(() => Date.now());
  const today = todayKey(new Date(now));
  const info = useMemo(() => dailyPuzzle(today), [today]);

  const [summaries, setSummaries] = useState<Map<string, Summary>>(new Map());
  const [localGames, setLocalGames] = useState<Game[] | null>(null);
  const [remote, setRemote] = useState<GameSummary[]>([]);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    getSummaries([info.puzzle.start, info.puzzle.target], ctrl.signal)
      .then(setSummaries)
      .catch(() => undefined); // Summaries are decoration; the puzzle works without them.
    return () => ctrl.abort();
  }, [info]);

  useEffect(() => {
    let cancelled = false;
    void db.games
      .where('mode')
      .equals('daily')
      .toArray()
      .then((games) => !cancelled && setLocalGames(games));
    return () => {
      cancelled = true;
    };
  }, [today]);

  const uid = user?.uid;
  useEffect(() => {
    if (!firebaseConfigured || !uid) return;
    let cancelled = false;
    fetchMyDailySummaries()
      .then((s) => !cancelled && setRemote(s))
      .catch((err: unknown) => console.warn('Could not load synced dailies', err));
    return () => {
      cancelled = true;
    };
  }, [uid, today]);

  const attempt = localGames ? firstAttempt(localGames, info.boardId) : undefined;
  const remoteToday = remote.find((s) => s.boardId === info.boardId);

  useEffect(() => {
    setAnalysis(null);
    if (!attempt) return;
    let cancelled = false;
    void db.analyses.get(attempt.id).then((a) => {
      if (cancelled) return;
      setAnalysis(a ?? null);
      // Re-publish (idempotent) in case the submission after the game failed, e.g. offline.
      if (attempt.status !== 'playing') {
        void submitResult(attempt).then(() => a && updateResultAnalysis(attempt, a));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const streak = useMemo(() => computeStreak([...(localGames ?? []), ...remote], new Date(now)), [localGames, remote, now]);

  const week = useMemo(() => {
    const days = lastDays(today, 7);
    return days.map((date) => {
      const boardId = `daily-${date}`;
      const local = localGames ? firstAttempt(localGames, boardId) : undefined;
      const synced = remote.find((s) => s.boardId === boardId);
      return { date, boardId, band: dailyPuzzle(date).band, local, synced };
    });
  }, [today, localGames, remote]);

  const start = () => {
    const meta: GameMeta = { mode: 'daily', boardId: info.boardId };
    navigate('/play', { state: { puzzle: info.puzzle, meta } });
  };

  const rules = describeRules(info.puzzle.rules);
  const countdown = formatDuration(msToNextUtcMidnight(now));

  return (
    <div className="page stack daily">
      <header className="card-dark daily-header">
        <div className="row">
          <strong>{new Date(`${today}T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}</strong>
          <span className="muted small">
            <Icon name="clock" size={14} /> next puzzle in {countdown}
          </span>
          <span className="pill">{info.band}</span>
          <span className="spacer" />
          <span className="daily-header-streak">
            <Icon name="flame" size={16} /> {streak.current} day streak <span className="muted">· best {streak.best}</span>
          </span>
        </div>
        <h1 className="daily-header-title">daily</h1>
        <div className="daily-pair">
          <ArticleCard role="Start" title={info.puzzle.start} summary={summaries.get(info.puzzle.start)} />
          <div className="daily-arrow" aria-hidden>
            <Icon name="arrow-right" size={22} />
          </div>
          <ArticleCard role="Target" title={info.puzzle.target} summary={summaries.get(info.puzzle.target)} />
        </div>
      </header>

      {localGames === null ? (
        <div className="row muted">
          <span className="spinner" /> Loading…
        </div>
      ) : attempt ? (
        <section className="card stack">
          <div className="row">
            <h2>Your result</h2>
            <span className={`pill daily-status daily-status-${attempt.status === 'won' ? 'won' : 'lost'}`}>
              {STATUS_LABEL[attempt.status]}
            </span>
          </div>
          {attempt.status === 'playing' ? (
            <div className="row">
              <p className="muted">Your attempt is still running — pick up where you left off. The clock resumes too.</p>
              <button className="btn btn-primary" onClick={() => navigate('/play', { state: { resumeId: attempt.id } })}>
                <Icon name="play" size={14} /> resume
              </button>
            </div>
          ) : attempt.status === 'abandoned' ? (
            <p className="muted">
              You gave up on today's daily. Only one attempt counts — come back tomorrow, or replay it unranked from{' '}
              <Link to="/history">History</Link>.
            </p>
          ) : (
            attempt.lostReason && <p className="muted">{attempt.lostReason}</p>
          )}
          {attempt.status !== 'playing' && <BoardScore game={attempt} analysis={analysis} />}
          <div className="row daily-result-stats">
            <div className="stat">
              <div className="value">{attempt.moves.length}</div>
              <div className="label">clicks</div>
            </div>
            <div className="stat">
              <div className="value">{formatDuration(attempt.activeMs)}</div>
              <div className="label">time</div>
            </div>
            {analysis && (
              <div className="stat">
                <div className="value">{Math.round(analysis.accuracy)}%</div>
                <div className="label">accuracy</div>
              </div>
            )}
          </div>
          {attempt.status !== 'playing' && (
            <>
              <ShareBox game={attempt} analysis={analysis} />
              <div className="row">
                <Link className="btn" to={`/analysis/${attempt.id}`}>
                  {analysis ? 'Open analysis' : 'Analyze my game'}
                </Link>
              </div>
            </>
          )}
        </section>
      ) : remoteToday ? (
        <section className="card stack">
          <h2>Your result</h2>
          <p className="muted">You already played today's daily on another device.</p>
          <div className="row daily-result-stats">
            <div className="stat">
              <div className="value">{STATUS_LABEL[remoteToday.status]}</div>
              <div className="label">result</div>
            </div>
            <div className="stat">
              <div className="value">{remoteToday.clicks}</div>
              <div className="label">clicks</div>
            </div>
            <div className="stat">
              <div className="value">{formatDuration(remoteToday.timeMs)}</div>
              <div className="label">time</div>
            </div>
          </div>
        </section>
      ) : (
        <section className="card stack">
          <h2>Ready?</h2>
          <p>
            Get from <strong>{info.puzzle.start}</strong> to <strong>{info.puzzle.target}</strong> using only links in
            the articles. Everyone gets the same pair today, and you get <strong>one attempt</strong>.
          </p>
          {rules.length > 0 && (
            <ul className="muted small">
              {rules.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <div className="row">
            <span className="rainbow-ring daily-cta-ring">
              <button className="btn btn-primary btn-lg daily-start" onClick={start}>
                <Icon name="calendar" size={18} /> play the daily
              </button>
            </span>
          </div>
        </section>
      )}

      {attempt && attempt.status !== 'playing' && <CrowdPanel game={attempt} analysis={analysis} />}

      <section className="card">
        <h2>Last 7 days</h2>
        <ul className="daily-week">
          {week.map(({ date, boardId, band, local, synced }) => {
            const status = local?.status ?? synced?.status;
            const clicks = local ? local.moves.length : synced?.clicks;
            const time = local ? local.activeMs : synced?.timeMs;
            const played = status !== undefined;
            return (
              <li key={boardId} className={played ? undefined : 'muted'}>
                <span className="daily-week-date">{date === today ? 'Today' : date}</span>
                <span className={`pill daily-band daily-band-${band}`}>{band}</span>
                {played ? (
                  <>
                    <span className={`daily-week-status daily-status-${status === 'won' ? 'won' : 'lost'}`}>
                      <Icon name={status === 'won' ? 'target' : 'x-circle'} size={14} /> {STATUS_LABEL[status]}
                    </span>
                    <span>
                      {clicks} click{clicks === 1 ? '' : 's'} · {formatDuration(time ?? 0)}
                    </span>
                    <span className="spacer" />
                    {local && local.status !== 'playing' && <Link to={`/analysis/${local.id}`}>Analysis</Link>}
                  </>
                ) : (
                  <span>Not played</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
