import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Icon, type IconName } from '../components/Icon';
import { BoardScore } from '../components/ScoreCurve';
import { db } from '../lib/db';
import { formatDuration } from '../lib/format';
import { finalScore } from '../lib/score';
import { dailyPuzzle, todayKey } from '../lib/puzzles';
import { CHALLENGES, type Difficulty } from '../lib/rules';
import { computeStreak } from '../lib/streaks';
import { getSummaries, type Summary } from '../lib/wiki/api';
import type { GameMeta } from '../store/game';
import { useRoom } from '../store/room';
import type { Analysis, Game } from '../types';
import { modeLabel, StatusPill } from './History';
import '../styles/home.css';

const DIFFICULTIES: { id: Difficulty; label: string; hint: string }[] = [
  { id: 'easy', label: 'easy', hint: 'Well-known target' },
  { id: 'medium', label: 'medium', hint: 'Obscure start, popular target' },
  { id: 'hard', label: 'hard', hint: 'Obscure on both ends' },
];

/** Icon tile color per challenge. */
const CHALLENGE_TINT: Record<string, string> = {
  'no-return': 'var(--t-red)',
  'blind-search': 'var(--t-purple)',
  'six-max': 'var(--t-pink)',
  sprint: 'var(--t-yellow)',
  checkpoints: 'var(--t-green)',
  forbidden: 'var(--t-orange)',
  philosophy: 'var(--t-teal)',
  'lead-only': 'var(--t-cyan)',
  'exactly-six': 'var(--t-blue)',
  hardcore: 'var(--t-slate)',
};

interface ChallengeRecord {
  played: number;
  wins: number;
  /** Won game with the fewest clicks (ties: fastest). */
  best: Game | null;
}

interface HomeData {
  games: Game[];
  /** Final overall score per analysed game. */
  scores: Map<string, number>;
  dailyAttempt: Game | null;
  dailyAnalysis: Analysis | null;
}

function msToNextUtcMidnight(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - now;
}

function challengeRecords(games: Game[]): Map<string, ChallengeRecord> {
  const out = new Map<string, ChallengeRecord>();
  for (const g of games) {
    if (g.mode !== 'challenge' || !g.challengeId || g.status === 'playing') continue;
    const r = out.get(g.challengeId) ?? { played: 0, wins: 0, best: null };
    r.played++;
    if (g.status === 'won') {
      r.wins++;
      const b = r.best;
      if (!b || g.moves.length < b.moves.length || (g.moves.length === b.moves.length && g.activeMs < b.activeMs)) r.best = g;
    }
    out.set(g.challengeId, r);
  }
  return out;
}

function Tile({ icon, tint, size = 'md' }: { icon: IconName; tint: string; size?: 'md' | 'lg' }) {
  return (
    <span className={`icon-tile${size === 'lg' ? ' lg' : ''}`} style={{ ['--tile' as string]: tint }}>
      <Icon name={icon} size={size === 'lg' ? 26 : 20} />
    </span>
  );
}

function HeroArt({ title, summary, role }: { title: string; summary: Summary | undefined; role: 'start' | 'target' }) {
  return (
    <figure className={`daily-art daily-art-${role}`}>
      {summary?.thumbnail ? (
        <img src={summary.thumbnail} alt="" />
      ) : (
        <span className="daily-art-fallback">{title.charAt(0)}</span>
      )}
      <figcaption>
        <Icon name={role === 'start' ? 'play' : 'target'} size={12} /> {role}
      </figcaption>
    </figure>
  );
}

function DailyHero({ data, now }: { data: HomeData | null; now: number }) {
  const navigate = useNavigate();
  const info = dailyPuzzle(todayKey(new Date(now)));
  const { start: startTitle, target: targetTitle } = info.puzzle;
  const streak = useMemo(() => computeStreak((data?.games ?? []).filter((g) => g.mode === 'daily'), new Date(now)), [data, now]);
  const [summaries, setSummaries] = useState<Map<string, Summary>>(new Map());
  const attempt = data?.dailyAttempt ?? null;
  const date = new Date(`${info.dateKey}T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

  useEffect(() => {
    const ac = new AbortController();
    getSummaries([startTitle, targetTitle], ac.signal, 480)
      .then(setSummaries)
      .catch(() => undefined); // images are decoration
    return () => ac.abort();
  }, [startTitle, targetTitle]);

  const start = () => {
    const meta: GameMeta = { mode: 'daily', boardId: info.boardId };
    navigate('/play', { state: { puzzle: info.puzzle, meta } });
  };

  return (
    <section className="card-dark daily-hero" aria-labelledby="daily-title">
      <div className="daily-hero-glow" aria-hidden />
      <div className="daily-hero-main">
        <div className="row daily-hero-meta">
          <strong>{date}</strong>
          <span className="muted">
            <Icon name="clock" size={14} /> {formatDuration(msToNextUtcMidnight(now))} left
          </span>
          <span className="pill">{info.band}</span>
        </div>
        <h2 id="daily-title" className="daily-hero-label">
          daily
        </h2>
        <h1 className="daily-hero-path">
          <span>{startTitle}</span>
          <Icon name="arrow-right" size={40} className="daily-hero-arrow" />
          <span className="daily-hero-target">{targetTitle}</span>
        </h1>
        <p className="daily-hero-blurb muted">Same pair for everyone on Earth. One shot.</p>
        <div className="row daily-hero-actions">
          {attempt && attempt.status !== 'playing' ? (
            <>
              <Link className="btn btn-light btn-lg" to={`/analysis/${attempt.id}`}>
                <Icon name="chart" size={16} /> see your analysis
              </Link>
              <Link className="btn btn-ghost-light btn-lg" to="/daily">
                today’s board
              </Link>
            </>
          ) : attempt ? (
            <span className="rainbow-ring daily-cta-ring">
              <button className="btn btn-light btn-lg daily-cta" onClick={() => navigate('/play', { state: { resumeId: attempt.id } })}>
                <Icon name="play" size={16} /> resume your daily
              </button>
            </span>
          ) : (
            <span className="rainbow-ring daily-cta-ring">
              <button className="btn btn-light btn-lg daily-cta" onClick={start}>
                <Icon name="calendar" size={18} /> play the daily
              </button>
            </span>
          )}
          <span className="daily-streak">
            <Icon name="flame" size={16} /> {streak.current} day streak <span className="muted">· best {streak.best}</span>
          </span>
        </div>
        {attempt && attempt.status !== 'playing' && (
          <div className="daily-hero-score">
            <BoardScore game={attempt} analysis={data?.dailyAnalysis ?? null} />
          </div>
        )}
      </div>
      <div className="daily-hero-art" aria-hidden>
        <HeroArt title={targetTitle} summary={summaries.get(targetTitle)} role="target" />
        <HeroArt title={startTitle} summary={summaries.get(startTitle)} role="start" />
      </div>
    </section>
  );
}

export function Home() {
  const [data, setData] = useState<HomeData | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>('easy');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const boardId = dailyPuzzle(todayKey(new Date(now))).boardId;
  useEffect(() => {
    let live = true;
    (async () => {
      const games = await db.games.orderBy('startedAt').reverse().toArray();
      const analyses = await db.analyses.toArray();
      const byId = new Map(analyses.map((a) => [a.gameId, a]));
      const scores = new Map<string, number>();
      for (const g of games) {
        const s = finalScore(g, byId.get(g.id) ?? null);
        if (s !== null) scores.set(g.id, s);
      }
      const dailyAttempt = games.filter((g) => g.boardId === boardId).sort((a, b) => a.startedAt - b.startedAt)[0] ?? null;
      const dailyAnalysis = dailyAttempt ? (analyses.find((a) => a.gameId === dailyAttempt.id) ?? null) : null;
      if (live) setData({ games, scores, dailyAttempt, dailyAnalysis });
    })().catch((e: unknown) => {
      console.error('Loading local history failed', e);
      if (live) setData({ games: [], scores: new Map(), dailyAttempt: null, dailyAnalysis: null });
    });
    return () => {
      live = false;
    };
  }, [boardId]);

  const records = useMemo(() => challengeRecords(data?.games ?? []), [data]);
  const roomCode = useRoom((s) => s.code);
  const finished = (data?.games ?? []).filter((g) => g.status !== 'playing');
  const wins = finished.filter((g) => g.status === 'won').length;
  const scored = finished.map((g) => data?.scores.get(g.id)).filter((s): s is number => s !== undefined);
  const recent = finished.slice(0, 5);

  return (
    <div className="page home">
      <p className="home-tagline">
        Race across Wikipedia, one link at a time. <span className="muted">Then see every click graded.</span>
      </p>

      <DailyHero data={data} now={now} />

      <section className="home-grid">
        <article className="card-dark game-tile">
          <div className="game-tile-head">
            <Tile icon="dice" tint="var(--t-blue)" size="lg" />
            <h2>standard</h2>
          </div>
          <p className="muted">A random pair of articles. Classic rules, unlimited practice.</p>
          <div className="segmented" role="radiogroup" aria-label="Difficulty">
            {DIFFICULTIES.map((d) => (
              <button
                key={d.id}
                type="button"
                role="radio"
                aria-checked={difficulty === d.id}
                className={difficulty === d.id ? 'active' : undefined}
                title={d.hint}
                onClick={() => setDifficulty(d.id)}
              >
                {d.label}
              </button>
            ))}
          </div>
          <span className="spacer" />
          <Link className="btn btn-light" to={`/play?mode=standard&difficulty=${difficulty}`}>
            <Icon name="play" size={14} /> play {difficulty}
          </Link>
        </article>

        <article className="card-dark game-tile">
          <div className="game-tile-head">
            <Tile icon="user" tint="var(--t-pink)" size="lg" />
            <h2>multiplayer</h2>
          </div>
          <p className="muted">1v1 duels and room races, live. Host a public room or invite friends with a private code.</p>
          {roomCode && (
            <p className="small">
              You’re in room <strong>{roomCode}</strong>.
            </p>
          )}
          <span className="spacer" />
          <Link className="btn btn-light" to={roomCode ? `/room/${roomCode}` : '/multiplayer'}>
            <Icon name="flag" size={14} /> {roomCode ? 'back to your room' : 'find a race'}
          </Link>
        </article>

        <article className="card-dark game-tile">
          <div className="game-tile-head">
            <Tile icon="wrench" tint="var(--t-orange)" size="lg" />
            <h2>custom</h2>
          </div>
          <p className="muted">Pick any two articles, bend every rule, and share the puzzle as a link with its own leaderboard.</p>
          <span className="spacer" />
          <Link className="btn btn-light" to="/custom">
            <Icon name="wrench" size={14} /> build a puzzle
          </Link>
        </article>

        <article className="card-dark game-tile">
          <div className="game-tile-head">
            <Tile icon="chart" tint="var(--t-purple)" size="lg" />
            <h2>your games</h2>
          </div>
          <div className="row game-tile-stats">
            <div className="stat">
              <span className="value">{finished.length}</span>
              <span className="label">played</span>
            </div>
            <div className="stat">
              <span className="value">{finished.length ? Math.round((100 * wins) / finished.length) : 0}%</span>
              <span className="label">solved</span>
            </div>
            <div className="stat">
              <span className="value">{scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : '–'}</span>
              <span className="label">avg score</span>
            </div>
          </div>
          <span className="spacer" />
          <Link className="btn btn-light" to="/history">
            <Icon name="chart" size={14} /> history & analysis
          </Link>
        </article>
      </section>

      <section id="challenges" className="home-section">
        <div className="home-section-head">
          <h2>challenges</h2>
          <span className="muted">Fixed rule twists on a fresh pair every run. Beat your best.</span>
        </div>
        <div className="challenge-grid">
          {CHALLENGES.map((c) => {
            const rec = records.get(c.id);
            return (
              <Link key={c.id} to={`/play?challenge=${c.id}`} className="card-dark challenge-tile">
                <div className="game-tile-head">
                  <Tile icon={c.icon} tint={CHALLENGE_TINT[c.id] ?? 'var(--t-slate)'} />
                  <h3>{c.name.toLowerCase()}</h3>
                  <span className="pill">{c.difficulty}</span>
                </div>
                <p className="muted small">{c.blurb}</p>
                <span className="spacer" />
                <div className="row challenge-tile-foot small">
                  <span className="muted">
                    {rec?.best
                      ? `best ${rec.best.moves.length} clicks · ${formatDuration(rec.best.activeMs)}`
                      : rec
                        ? `${rec.played} attempt${rec.played === 1 ? '' : 's'}, not beaten yet`
                        : 'not played yet'}
                  </span>
                  <span className="spacer" />
                  <span className="challenge-play">
                    play <Icon name="arrow-right" size={14} />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      <section className="home-section">
        <div className="home-section-head">
          <h2>recent games</h2>
          {finished.length > 5 && (
            <Link to="/history" className="muted">
              all history <Icon name="arrow-right" size={14} />
            </Link>
          )}
        </div>
        {data === null ? (
          <span className="spinner" />
        ) : recent.length === 0 ? (
          <p className="muted">No games yet. Every game is saved on this device and can be analysed afterwards.</p>
        ) : (
          <ul className="recent-list">
            {recent.map((g) => (
              <li key={g.id}>
                <Link to={`/analysis/${g.id}`} className="recent-row">
                  <span className="recent-route">
                    {g.puzzle.start} <Icon name="arrow-right" size={13} /> <strong>{g.puzzle.target}</strong>
                  </span>
                  <span className="muted small">{modeLabel(g)}</span>
                  <StatusPill game={g} />
                  <span className="small">{g.moves.length} clicks</span>
                  <span className="small">{formatDuration(g.activeMs)}</span>
                  <span className="small recent-acc" title="Overall score">{data.scores.get(g.id) ?? '—'}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="home-section how">
        <div className="home-section-head">
          <h2>how it works</h2>
        </div>
        <ol className="how-steps">
          <li>
            <Tile icon="file" tint="var(--t-cyan)" />
            <div>
              <strong>Start on one article.</strong>
              <span className="muted"> The target is shown at the top.</span>
            </div>
          </li>
          <li>
            <Tile icon="link" tint="var(--t-green)" />
            <div>
              <strong>Click links inside the article.</strong>
              <span className="muted"> No search box, no URL bar. Back counts as a click.</span>
            </div>
          </li>
          <li>
            <Tile icon="target" tint="var(--t-pink)" />
            <div>
              <strong>Reach the target.</strong>
              <span className="muted"> Fewer clicks and less time is better; loading time doesn’t count.</span>
            </div>
          </li>
          <li>
            <Tile icon="chart" tint="var(--t-purple)" />
            <div>
              <strong>Study the analysis.</strong>
              <span className="muted"> Every click graded against the true shortest path, plus the route you missed.</span>
            </div>
          </li>
        </ol>
      </section>
    </div>
  );
}
