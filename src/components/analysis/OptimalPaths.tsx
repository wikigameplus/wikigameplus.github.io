import { formatDist } from '../../lib/format';
import type { Analysis, Game } from '../../types';
import { Icon } from '../Icon';
import { clicksWord, type StepProps, WikiLink } from './common';

/** Clicks the player actually needed from path index k to reach that step's goal, or null if never reached. */
function clicksTaken(game: Game, goals: string[], k: number): number | null {
  for (let j = k; j < game.path.length; j++) {
    if (game.path[j] === goals[k]) return j - k;
    if (goals[j] !== goals[k]) return null;
  }
  return null;
}

export function OptimalPaths({ game, analysis, step, onStep }: { game: Game; analysis: Analysis } & StepProps) {
  return (
    <section className="card stack">
      <h2>Optimal paths</h2>
      {analysis.optimal.map((o, i) => (
        <div key={`${o.from}>${o.goal}`} className="an-optimal">
          <div className="row">
            {analysis.optimal.length > 1 ? <span className="pill">Segment {i + 1}</span> : null}
            <span>
              <strong>{o.from}</strong> <span className="muted">→</span> <strong>{o.goal}</strong>
            </span>
            <span className="pill an-d">
              {formatDist(o.d)} {clicksWord(o.d)}
            </span>
            {o.firstSteps !== null ? (
              <span className="small muted">
                {o.firstSteps} shortest first step{o.firstSteps === 1 ? '' : 's'}
              </span>
            ) : null}
          </div>
          {o.path ? (
            <ol className="an-chain">
              {o.path.map((t, j) => (
                <li key={`${j}:${t}`}>
                  <WikiLink title={t} />
                </li>
              ))}
            </ol>
          ) : (
            <p className="small muted">A shortest path could not be reconstructed within the request budget.</p>
          )}
        </div>
      ))}

      <h3>From each page you were on</h3>
      <table className="an-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Page</th>
            <th>Goal</th>
            <th title="Shortest distance from this page to the goal">Away</th>
            <th title="Clicks you actually needed from here">You took</th>
          </tr>
        </thead>
        <tbody>
          {game.path.map((title, k) => {
            const d = analysis.dByStep[k];
            const taken = clicksTaken(game, analysis.goals, k);
            const over = taken !== null && Number.isFinite(d.max) && taken > d.max;
            return (
              <tr key={k} className={k === step ? 'selected' : ''} onClick={() => onStep(k)}>
                <td>{k}</td>
                <td>{title}</td>
                <td className="muted">{analysis.goals[k]}</td>
                <td>
                  {formatDist(d)} {d.max === 0 ? <Icon name="target" size={13} /> : null}
                </td>
                <td className={over ? 'an-over' : ''}>{taken === null ? '—' : taken}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
