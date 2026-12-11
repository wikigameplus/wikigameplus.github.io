import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { Link } from 'react-router';
import { db } from '../lib/db';
import { formatDuration } from '../lib/format';
import { CHALLENGES, DEFAULT_RULES, describeRules } from '../lib/rules';
import type { Game } from '../types';
import '../styles/pages.css';

interface ChallengeRecord {
  played: number;
  wins: number;
  /** Won game with the fewest clicks (ties: fastest). */
  best: Game | null;
}

function records(games: Game[]): Map<string, ChallengeRecord> {
  const out = new Map<string, ChallengeRecord>();
  for (const g of games) {
    if (!g.challengeId || g.status === 'playing') continue;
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

export function Challenges() {
  const [byId, setById] = useState<Map<string, ChallengeRecord> | null>(null);

  useEffect(() => {
    let live = true;
    db.games
      .where('mode')
      .equals('challenge')
      .toArray()
      .then(
        (games) => live && setById(records(games)),
        (e: unknown) => {
          console.error('Loading challenge history failed', e);
          if (live) setById(new Map());
        },
      );
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="page challenges-page">
      <h1>Challenges</h1>
      <p className="muted">Fixed rule sets on random article pairs. Each run gets a fresh pair — beat your best.</p>
      <div className="challenge-grid">
        {CHALLENGES.map((c) => {
          const lines = describeRules({ ...DEFAULT_RULES, ...c.rules });
          if (c.checkpoints) lines.push(`${c.checkpoints} random checkpoints, in order`);
          const rec = byId?.get(c.id);
          return (
            <article key={c.id} className="card challenge-card">
              <div className="mode-head">
                <span className="mode-icon" aria-hidden>
                  <Icon name={c.icon} size={22} />
                </span>
                <h2>{c.name}</h2>
                <span className={`pill diff-${c.difficulty}`}>{c.difficulty}</span>
              </div>
              <p>{c.blurb}</p>
              {c.target && (
                <p className="small">
                  Target: <strong>{c.target}</strong>
                </p>
              )}
              {lines.length > 0 && (
                <ul className="rule-lines small">
                  {lines.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              )}
              <span className="spacer" />
              <div className="challenge-best small">
                {byId === null ? (
                  <span className="muted">…</span>
                ) : rec?.best ? (
                  <Link to={`/analysis/${rec.best.id}`} title="Open the analysis of your best run">
                    <Icon name="trophy" size={14} /> Best: {rec.best.moves.length} click{rec.best.moves.length === 1 ? '' : 's'} in {formatDuration(rec.best.activeMs)}
                    <span className="muted">
                      {' '}
                      · {rec.wins}/{rec.played} won
                    </span>
                  </Link>
                ) : rec ? (
                  <span className="muted">
                    Not beaten yet · {rec.played} attempt{rec.played === 1 ? '' : 's'}
                  </span>
                ) : (
                  <span className="muted">Not played yet</span>
                )}
              </div>
              <Link className="btn btn-primary" to={`/play?challenge=${c.id}`}>
                <Icon name="play" size={14} /> Play
              </Link>
            </article>
          );
        })}
      </div>
    </div>
  );
}
