import { useEffect, useState } from 'react';
import { Icon, type IconName } from './Icon';
import { formatDuration } from '../lib/format';
import { findPenalty } from '../lib/score';
import type { Summary } from '../lib/wiki/api';
import { elapsedMs, goalsOf, useGame } from '../store/game';
import type { Dist } from '../types';

function hintLabel(d: Dist | null): { text: string; icon: IconName; cls: string } | null {
  if (!d) return null;
  if (d.max === 1) return { text: 'One click away', icon: 'flame', cls: 'hot' };
  if (d.max === 2) return { text: 'Warm — 2 clicks', icon: 'thermometer', cls: 'warm' };
  if (d.min >= 3) return { text: 'Cold — 3+ clicks', icon: 'snowflake', cls: 'cold' };
  return { text: 'Unclear', icon: 'help', cls: 'cold' };
}

interface Props {
  targetSummary: Summary | null;
  onBack: () => void;
  onGiveUp: () => void;
}

export function GameHud({ targetSummary, onBack, onGiveUp }: Props) {
  const game = useGame((s) => s.game);
  const loading = useGame((s) => s.loading);
  const stack = useGame((s) => s.stack);
  const goalIdx = useGame((s) => s.goalIdx);
  const hint = useGame((s) => s.hint);
  const searchingHere = useGame((s) => s.tel.findUsed);
  const checkTime = useGame((s) => s.checkTime);
  const [, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      setTick((t) => t + 1);
      checkTime();
    }, 250);
    return () => clearInterval(id);
  }, [checkTime]);

  if (!game) return null;
  const rules = game.puzzle.rules;
  const goals = goalsOf(game.puzzle);
  const elapsed = elapsedMs(useGame.getState());
  const clicks = game.moves.length;
  const remaining = rules.timeLimitSec ? rules.timeLimitSec * 1000 - elapsed : null;
  const h = hintLabel(hint);
  const trail = game.path.slice(-6);
  const searchedPages = game.moves.filter((m) => m.findUsed).length + (searchingHere ? 1 : 0);

  return (
    <div className="hud">
      <div className="hud-main">
        <div className="hud-route">
          <span className="hud-start" title="Start">{game.puzzle.start}</span>
          {goals.map((g, i) => (
            <span key={g} className={`hud-goal${i < goalIdx ? ' done' : ''}${i === goalIdx ? ' current' : ''}`}>
              <span className="arrow">→</span>
              <Icon name={i < goals.length - 1 ? 'flag' : 'target'} size={16} />
              <span className="hud-goal-title">{g}</span>
              {i === goals.length - 1 && targetSummary && (
                <span className="hud-target-card card">
                  {targetSummary.thumbnail && <img src={targetSummary.thumbnail} alt="" />}
                  <strong>{targetSummary.title}</strong>
                  {targetSummary.description && <em className="muted">{targetSummary.description}</em>}
                  <span className="small">{targetSummary.extract}</span>
                </span>
              )}
            </span>
          ))}
        </div>
        <div className="spacer" />
        {game.status === 'playing' && searchedPages > 0 && (
          <span className="hud-search" title="Page search costs score: −10% for the first page, −5% per extra page (max −30%)">
            <Icon name="search" size={14} /> search used on {searchedPages} page{searchedPages === 1 ? '' : 's'} · −
            {Math.round(findPenalty(searchedPages) * 100)}% score
          </span>
        )}
        {h && (
          <span className={`hud-hint ${h.cls}`}>
            <Icon name={h.icon} size={15} /> {h.text}
          </span>
        )}
        <div className="stat hud-stat">
          <span className="value">
            {clicks}
            {rules.clickLimit ? <span className="muted">/{rules.clickLimit}</span> : null}
            {rules.exactClicks ? <span className="muted">/{rules.exactClicks}</span> : null}
          </span>
          <span className="label">clicks</span>
        </div>
        <div className={`stat hud-stat${remaining !== null && remaining < 15000 ? ' urgent' : ''}`}>
          <span className="value">{formatDuration(remaining ?? elapsed)}</span>
          <span className="label">{remaining !== null ? 'left' : 'time'}</span>
        </div>
        {loading && <span className="spinner" aria-label="Loading" />}
        {rules.back && (
          <button className="btn" onClick={onBack} disabled={loading || stack.length < 2 || game.status !== 'playing'}>
            <Icon name="arrow-left" size={14} /> Back
          </button>
        )}
        <button className="btn btn-danger" onClick={onGiveUp} disabled={game.status !== 'playing'}>
          Give up
        </button>
      </div>
      <div className="hud-trail small muted">
        {game.path.length > trail.length && <span>… </span>}
        {trail.map((t, i) => (
          <span key={`${i}-${t}`}>
            {i > 0 && ' › '}
            {t}
          </span>
        ))}
      </div>
    </div>
  );
}
