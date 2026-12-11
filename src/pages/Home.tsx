import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { Link } from 'react-router';
import { db } from '../lib/db';
import { formatDuration } from '../lib/format';
import { dailyPuzzle, todayKey } from '../lib/puzzles';
import { CHALLENGES, type Difficulty } from '../lib/rules';
import { computeStreak } from '../lib/streaks';
import type { Game } from '../types';
import { modeLabel, StatusPill } from './History';
import '../styles/pages.css';

const DIFFICULTIES: { id: Difficulty; label: string; hint: string }[] = [
  { id: 'easy', label: 'Easy', hint: 'Well-known target' },
  { id: 'medium', label: 'Medium', hint: 'Obscure start, popular target' },
  { id: 'hard', label: 'Hard', hint: 'Obscure on both ends' },
];

interface HomeData {
  recent: Game[];
  accuracy: Map<string, number>;
  streak: { current: number; best: number; playedToday: boolean };
}

export function Home() {
  const [data, setData] = useState<HomeData | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>('easy');
  const today = dailyPuzzle(todayKey());

  useEffect(() => {
    let live = true;
    (async () => {
      const [recent, dailies] = await Promise.all([
        db.games.orderBy('startedAt').reverse().limit(5).toArray(),
        db.games.where('mode').equals('daily').toArray(),
      ]);
      const analyses = await db.analyses.bulkGet(recent.map((g) => g.id));
      const accuracy = new Map<string, number>();
      for (const a of analyses) if (a) accuracy.set(a.gameId, a.accuracy);
      if (live) setData({ recent, accuracy, streak: computeStreak(dailies) });
    })().catch((e: unknown) => {
      console.error('Loading local history failed', e);
      if (live) setData({ recent: [], accuracy: new Map(), streak: { current: 0, best: 0, playedToday: false } });
    });
    return () => {
      live = false;
    };
  }, []);

  const streak = data?.streak;

  return (
    <div className="page home-page">
      <section className="hero">
        <h1>
          Race across Wikipedia, <span className="accent">one link at a time.</span>
        </h1>
        <p className="lead">
          Get from one article to another using only the links inside them. Then get a chess-engine-style review of every click:
          the shortest path you missed, where you lost ground, and how your route zoomed out to hubs before homing in on the target.
        </p>
      </section>

      <section className="mode-grid">
        <div className="card mode-card mode-daily">
          <div className="mode-head">
            <span className="mode-icon" aria-hidden>
              <Icon name="calendar" size={22} />
            </span>
            <h2>Daily</h2>
            <span className="pill">{today.band}</span>
          </div>
          <p className="muted">Same puzzle for everyone today. One ranked attempt, then compare your route with the crowd.</p>
          <div className="row streak">
            <span title="Current streak">
              <Icon name="flame" /> <strong>{streak?.current ?? '–'}</strong> day{streak?.current === 1 ? '' : 's'}
            </span>
            <span className="muted small">best {streak?.best ?? '–'}</span>
          </div>
          <span className="spacer" />
          <Link className="btn btn-primary" to="/daily">
            {streak?.playedToday ? 'See today’s result' : 'Play today’s puzzle'}
          </Link>
        </div>

        <div className="card mode-card">
          <div className="mode-head">
            <span className="mode-icon" aria-hidden>
              <Icon name="dice" size={22} />
            </span>
            <h2>Standard</h2>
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
          <span className="muted small">{DIFFICULTIES.find((d) => d.id === difficulty)?.hint}</span>
          <span className="spacer" />
          <Link className="btn btn-primary" to={`/play?mode=standard&difficulty=${difficulty}`}>
            Play {difficulty}
          </Link>
        </div>

        <div className="card mode-card">
          <div className="mode-head">
            <span className="mode-icon" aria-hidden>
              <Icon name="trophy" size={22} />
            </span>
            <h2>Challenges</h2>
          </div>
          <p className="muted">
            {CHALLENGES.length} rule twists: no Back button, no find-in-page, forbidden countries, exactly six clicks…
          </p>
          <p className="challenge-icons" aria-hidden>
            {CHALLENGES.map((c) => (
              <Icon key={c.id} name={c.icon} />
            ))}
          </p>
          <span className="spacer" />
          <Link className="btn" to="/challenges">
            Browse challenges
          </Link>
        </div>

        <div className="card mode-card">
          <div className="mode-head">
            <span className="mode-icon" aria-hidden>
              <Icon name="wrench" size={22} />
            </span>
            <h2>Custom</h2>
          </div>
          <p className="muted">Pick the start and target, toggle every rule, and share the puzzle as a link with its own leaderboard.</p>
          <span className="spacer" />
          <Link className="btn" to="/custom">
            Build a puzzle
          </Link>
        </div>
      </section>

      <section className="recent">
        <div className="row">
          <h2>Recent games</h2>
          <span className="spacer" />
          {data && data.recent.length > 0 && <Link to="/history">All history →</Link>}
        </div>
        {data === null ? (
          <span className="spinner" aria-label="Loading" />
        ) : data.recent.length === 0 ? (
          <p className="muted">No games yet — your games are saved on this device and every one can be analysed afterwards.</p>
        ) : (
          <ul className="recent-list">
            {data.recent.map((g) => {
              const acc = data.accuracy.get(g.id);
              return (
                <li key={g.id}>
                  <Link to={`/analysis/${g.id}`} className="card recent-item">
                    <span className="recent-route">
                      {g.puzzle.start} → <strong>{g.puzzle.target}</strong>
                    </span>
                    <span className="recent-meta">
                      <StatusPill game={g} />
                      <span className="muted small">{modeLabel(g)}</span>
                      <span className="small">
                        {g.moves.length} click{g.moves.length === 1 ? '' : 's'}
                      </span>
                      <span className="small">{formatDuration(g.activeMs)}</span>
                      <span className="small">{acc === undefined ? 'not analysed' : `${Math.round(acc)}% accuracy`}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card how">
        <h2>How it works</h2>
        <ol>
          <li>You land on the start article and see the target.</li>
          <li>Click links inside the article to move — no search box, no URL bar, no outside tabs.</li>
          <li>Reach the target in as few clicks and as little time as you can.</li>
          <li>Open the analysis: each click is graded against the true shortest-path distance to the target.</li>
        </ol>
        <h3>Rules</h3>
        <ul>
          <li>Only blue links to other English Wikipedia articles count; redirects take you to their article.</li>
          <li>Back is allowed in Standard play, but it counts as a click.</li>
          <li>The clock only runs while you can read — article loading time is not counted.</li>
          <li>Challenges and custom puzzles can remove Back, find-in-page, link regions, or add checkpoints, limits and forbidden articles.</li>
        </ul>
      </section>
    </div>
  );
}
