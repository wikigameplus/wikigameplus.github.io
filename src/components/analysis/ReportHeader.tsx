import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Icon } from '../Icon';
import { GRADE_LABEL, GRADE_ORDER } from '../../lib/analysis/grade';
import { formatDate, formatDist, formatDuration, formatPct } from '../../lib/format';
import { CHALLENGES, describeRules } from '../../lib/rules';
import { shareText } from '../../lib/share';
import type { GameMeta } from '../../store/game';
import { wikiUrl } from '../../lib/wiki/api';
import type { Analysis, Dist, Game } from '../../types';
import { WikiLink } from './common';
import { BoardScore, GameScore } from '../ScoreCurve';
import { parOf } from '../../lib/score';

function modeLabel(game: Game): string {
  switch (game.mode) {
    case 'daily':
      return game.boardId?.startsWith('daily-') ? `Daily ${game.boardId.slice(6)}` : 'Daily';
    case 'challenge': {
      const preset = CHALLENGES.find((c) => c.id === game.challengeId);
      return preset ? preset.name : 'Challenge';
    }
    case 'custom':
      return game.boardId ? 'Custom (shared seed)' : 'Custom';
    case 'standard':
      return 'Standard';
    case 'race':
      return game.roomId ? `Multiplayer · room ${game.roomId}` : 'Multiplayer';
  }
}

function StatusPill({ game }: { game: Game }) {
  switch (game.status) {
    case 'won':
      return <span className="pill an-status an-status-won">Won</span>;
    case 'lost':
      return <span className="pill an-status an-status-lost">Lost{game.lostReason ? ` — ${game.lostReason}` : ''}</span>;
    case 'abandoned':
      return <span className="pill an-status an-status-lost">Gave up</span>;
    case 'playing':
      return <span className="pill an-status">Unfinished</span>;
  }
}

export function ReportHeader({ game, analysis }: { game: Game; analysis: Analysis | null }) {
  const navigate = useNavigate();
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const { puzzle } = game;
  const rules = describeRules(puzzle.rules);
  const optimal: Dist | null = analysis?.optimal.length
    ? analysis.optimal.reduce((s, o) => ({ min: s.min + o.d.min, max: s.max + o.d.max }), { min: 0, max: 0 })
    : null;
  const finalPage = game.path[game.path.length - 1];

  const replay = () => {
    // Replays are unranked: a board accepts only the first attempt.
    const meta: GameMeta = { mode: game.mode, challengeId: game.challengeId };
    void navigate('/play', { state: { puzzle, meta } });
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shareText(game, analysis));
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
    setTimeout(() => setCopied(null), 2000);
  };

  return (
    <section className="card an-header stack">
      <div className="row an-route">
        <WikiLink title={puzzle.start} />
        {puzzle.rules.checkpoints.map((cp, i) => (
          <span key={cp} className="row an-route-cp">
            <span className="muted">→</span>
            <span className={`an-checkpoint${i < game.checkpointsHit ? ' an-checkpoint-hit' : ''}`} title="Checkpoint">
              <Icon name={i < game.checkpointsHit ? 'check' : 'diamond'} size={14} />{' '}
              <WikiLink title={cp} />
            </span>
          </span>
        ))}
        <span className="muted">→</span>
        <strong>
          <Icon name="target" size={16} /> <WikiLink title={puzzle.target} />
        </strong>
      </div>

      <div className="row small">
        <span className="pill">{modeLabel(game)}</span>
        <StatusPill game={game} />
        {game.status !== 'won' && finalPage !== puzzle.start ? (
          <span className="muted">
            ended on <WikiLink title={finalPage} />
          </span>
        ) : null}
        <span className="muted">{formatDate(game.startedAt)}</span>
        {puzzle.rules.checkpoints.length ? (
          <span className="muted">
            checkpoints {game.checkpointsHit}/{puzzle.rules.checkpoints.length}
          </span>
        ) : null}
      </div>

      <div className="an-stats">
        <div className="stat">
          <span className="value">{game.moves.length}</span>
          <span className="label">Clicks</span>
        </div>
        <div className="stat">
          <span className="value">{formatDuration(game.activeMs)}</span>
          <span className="label">Time</span>
        </div>
        <div className="stat">
          <span className="value">{optimal ? formatDist(optimal) : '…'}</span>
          <span className="label">Optimal clicks</span>
        </div>
        <div className="stat">
          <span className="value">{analysis ? (game.moves.length ? `${analysis.accuracy}%` : '—') : '…'}</span>
          <span className="label">Accuracy</span>
        </div>
        <div className="stat">
          <span className="value">{analysis ? formatPct(analysis.efficiency) : '…'}</span>
          <span className="label">Efficiency</span>
        </div>
      </div>

      {game.status !== 'playing' && (
        <div className="an-score">
          {game.boardId ? (
            <BoardScore game={game} analysis={analysis} />
          ) : (
            <GameScore game={game} analysis={analysis} par={parOf(analysis)} />
          )}
        </div>
      )}

      {analysis && game.moves.length ? (
        <div className="row">
          {GRADE_ORDER.filter((g) => analysis.gradeCounts[g] > 0).map((g) => (
            <span key={g} className={`grade-badge grade-${g}`}>
              {GRADE_LABEL[g]} × {analysis.gradeCounts[g]}
            </span>
          ))}
        </div>
      ) : null}

      <div className="small">
        <strong>Rules: </strong>
        {rules.length ? rules.join(' · ') : 'Standard rules (Back and find-in-page allowed).'}
      </div>

      {analysis?.notes.length ? (
        <details className="an-notes small">
          <summary>Limits of this analysis ({analysis.notes.length})</summary>
          <ul>
            {analysis.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          <p className="muted">
            Distances come from the live Wikipedia API; ranges like “2–3” or “≥4” mean the exact value could not be pinned
            down within the request budget.
          </p>
        </details>
      ) : null}

      <div className="row">
        <button className="btn btn-primary" onClick={replay}>
          <Icon name="refresh" size={14} /> Replay same puzzle
        </button>
        <button className="btn" onClick={() => void copy()}>
          {copied === 'ok' ? <><Icon name="check" size={14} /> Copied</> : copied === 'fail' ? 'Copy failed' : <><Icon name="copy" size={14} /> Copy share text</>}
        </button>
        <a className="btn" href={wikiUrl(puzzle.target)} target="_blank" rel="noreferrer">
          Target on Wikipedia <Icon name="external" size={14} />
        </a>
      </div>
    </section>
  );
}
