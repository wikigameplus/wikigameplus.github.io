import { formatDuration } from '../lib/format';
import { standings, type Racer } from '../lib/multiplayer/protocol';
import { Icon } from './Icon';

function statusText(r: Racer): string {
  switch (r.status) {
    case 'won':
      return formatDuration(r.timeMs);
    case 'playing':
      return r.current ? `on ${r.current}` : 'racing';
    case 'lost':
      return 'out';
    case 'abandoned':
      return 'gave up';
    case 'lobby':
      return 'waiting';
  }
}

/** Ranked results of one round (live while it is running). */
export function RaceStandings({ racers, round }: { racers: Racer[]; round: number }) {
  const rows = standings(racers, round);
  if (!rows.length) return <p className="muted small">No one has started this round yet.</p>;
  return (
    <ol className="race-standings">
      {rows.map((r, i) => (
        <li key={r.id} className={`${r.self ? 'self ' : ''}${r.online ? '' : 'offline'} status-${r.status}`}>
          <span className="race-rank">{r.status === 'won' ? i + 1 : '–'}</span>
          <span className="race-name">
            {r.name}
            {r.self && <span className="muted"> (you)</span>}
          </span>
          <span className="race-status">
            {r.status === 'won' && <Icon name="target" size={13} />} {statusText(r)}
          </span>
          <span className="race-clicks">{r.clicks} clicks</span>
          <span className="race-score">{r.score ?? '—'}</span>
        </li>
      ))}
    </ol>
  );
}

/** Compact live strip of opponents shown under the in-game HUD. */
export function RaceBar({ racers, round }: { racers: Racer[]; round: number }) {
  const others = standings(racers, round).filter((r) => !r.self);
  if (!others.length) return null;
  return (
    <div className="race-bar" aria-label="Opponents">
      {others.map((r) => (
        <span key={r.id} className={`race-chip status-${r.status}${r.online ? '' : ' offline'}`} title={r.current ?? undefined}>
          <span className="race-dot" />
          <strong>{r.name}</strong>
          <span>{r.clicks}</span>
          <span className="race-chip-where">{statusText(r)}</span>
        </span>
      ))}
    </div>
  );
}
