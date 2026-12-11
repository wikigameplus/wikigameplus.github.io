import { useMemo, useState } from 'react';
import { Icon, type IconName } from '../Icon';
import { formatDist } from '../../lib/format';
import { REGION_LABELS } from '../../lib/rules';
import type { Alternative, Analysis, Game, Move, MoveAnalysis } from '../../types';
import { clicksWord, formatPos, formatSeconds, GradeBadge, sectionName, type StepProps } from './common';

function AlternativeLine({ alt, goal }: { alt: Alternative; goal: string }) {
  const where = `it sat in ${sectionName(alt.section)} (${REGION_LABELS[alt.region].toLowerCase()})${
    alt.posPct === null ? '' : ` at ${formatPos(alt.posPct)} of the page`
  }`;
  return (
    <li>
      <strong>{alt.title}</strong>
      {alt.text && alt.text !== alt.title ? <span className="muted"> “{alt.text}”</span> : null}
      <span className="pill an-d">d {formatDist(alt.d)}</span>
      <div className="small muted">
        {alt.d.max === 0
          ? `From here ${goal} itself was linked — ${where}.`
          : `From here ${alt.canonical} was ${formatDist(alt.d)} ${clicksWord(alt.d)} from ${goal}; ${where}.`}
      </div>
    </li>
  );
}

function Flags({ move, ma }: { move: Move; ma: MoveAnalysis | undefined }) {
  const flags: { icon: IconName; label: string; cls: string; title: string }[] = [];
  if (move.viaBack) flags.push({ icon: 'undo', label: 'Back', cls: '', title: 'Went back to the previous page' });
  if (ma?.loop && !move.viaBack) flags.push({ icon: 'refresh', label: 'Loop', cls: 'warn', title: 'Landed on a page already visited' });
  if (move.findUsed) flags.push({ icon: 'search', label: 'Find used', cls: '', title: 'Used find-in-page on this page' });
  if (move.findBlocked) flags.push({ icon: 'search', label: `Find blocked ×${move.findBlocked}`, cls: 'warn', title: 'Tried find-in-page while it was disabled' });
  if (move.hidden) flags.push({ icon: 'eye-off', label: 'Tab hidden', cls: 'warn', title: 'The tab was hidden while on this page' });
  if (ma && !ma.hopValid) flags.push({ icon: 'alert', label: 'Invalid hop', cls: 'bad', title: 'The clicked link was not found on the page' });
  if (ma?.targetWasLinked) {
    flags.push({ icon: 'target', label: `Missed win: ${ma.goal} was linked on this page`, cls: 'bad', title: 'One click would have reached the goal' });
  }
  if (!flags.length) return null;
  return (
    <div className="row an-flags">
      {flags.map((f) => (
        <span key={f.label} className={`an-flag ${f.cls}`} title={f.title}>
          <Icon name={f.icon} size={13} /> {f.label}
        </span>
      ))}
    </div>
  );
}

function MoveRow({
  move,
  ma,
  selected,
  expanded,
  onSelect,
  onToggle,
}: {
  move: Move;
  ma: MoveAnalysis | undefined;
  selected: boolean;
  expanded: boolean;
  onSelect: () => void;
  onToggle: () => void;
}) {
  const where = move.viaBack
    ? null
    : [
        move.linkRegion ? REGION_LABELS[move.linkRegion] : null,
        move.linkSection === null ? null : `§ ${move.linkSection || 'Lead'}`,
        move.linkPosPct === null ? null : `at ${formatPos(move.linkPosPct)}`,
      ]
        .filter(Boolean)
        .join(' · ');
  return (
    <li className={`an-move${selected ? ' selected' : ''}${ma ? ` grade-${ma.grade}` : ''}`}>
      <div className="an-move-main" role="button" tabIndex={0} onClick={onSelect} onKeyDown={(e) => e.key === 'Enter' && onSelect()}>
        <span className="an-move-no">{move.i + 1}.</span>
        <div className="an-move-body">
          <div className="row an-move-title">
            <span>
              {move.from} <span className="muted">→</span> {move.viaBack ? <Icon name="undo" size={14} /> : null}{' '}
              <strong>{move.to}</strong>
            </span>
            {ma ? <GradeBadge grade={ma.grade} /> : null}
          </div>
          <div className="row small muted an-move-meta">
            {move.anchorText && move.anchorText !== move.to ? <span>“{move.anchorText}”</span> : null}
            {ma ? (
              <>
                <span title="Distance to the goal before → after the click">
                  d {formatDist(ma.dFrom)} → {formatDist(ma.dTo)}
                </span>
                <span title="Best distance reachable with one click from this page">
                  best {formatDist(ma.best)}
                  {ma.bestCount > 1 ? ` (${ma.bestCount} links)` : ''}
                </span>
              </>
            ) : null}
            <span title="Time on the page before clicking"><Icon name="clock" size={13} /> {formatSeconds(move.dwellMs)}</span>
            {where ? <span>{where}</span> : null}
          </div>
          <Flags move={move} ma={ma} />
        </div>
      </div>
      {ma && !move.viaBack ? (
        <div className="an-move-more">
          <button className="an-link-btn small" onClick={onToggle}>
            <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={14} />{' '}
            {ma.alternatives.length ? `${ma.alternatives.length} better link${ma.alternatives.length > 1 ? 's' : ''}` : 'Alternatives'}
          </button>
          {expanded ? (
            ma.alternatives.length ? (
              <ul className="an-alts">
                {ma.alternatives.map((a) => (
                  <AlternativeLine key={a.i} alt={a} goal={ma.goal} />
                ))}
              </ul>
            ) : (
              <p className="small muted">
                {ma.grade === 'best'
                  ? 'Nothing on this page was closer — this was the best available click.'
                  : 'No link on this page was provably closer to the goal.'}
              </p>
            )
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export function MoveList({ game, analysis, step, onStep }: { game: Game; analysis: Analysis | null } & StepProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const byIndex = useMemo(() => new Map(analysis?.moves.map((m) => [m.i, m])), [analysis]);
  const last = game.path.length - 1;
  const finalD = analysis?.dByStep[last];

  const toggle = (i: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(i)) next.add(i);
      return next;
    });

  return (
    <section className="card an-movelist">
      <div className="row">
        <h2>Moves</h2>
        <span className="spacer" />
        {game.moves.some((m) => !m.viaBack) && analysis ? (
          <button
            className="an-link-btn small"
            onClick={() => setExpanded(expanded.size ? new Set() : new Set(game.moves.map((m) => m.i)))}
          >
            {expanded.size ? 'Collapse all' : 'Expand all'}
          </button>
        ) : null}
      </div>
      {game.moves.length === 0 ? <p className="muted">No moves were made in this game.</p> : null}
      <ol className="an-moves">
        {game.moves.map((m) => (
          <MoveRow
            key={m.i}
            move={m}
            ma={byIndex.get(m.i)}
            selected={step === m.i}
            expanded={expanded.has(m.i)}
            onSelect={() => onStep(m.i)}
            onToggle={() => toggle(m.i)}
          />
        ))}
        <li className={`an-move an-move-final${step === last ? ' selected' : ''}`}>
          <div className="an-move-main" role="button" tabIndex={0} onClick={() => onStep(last)} onKeyDown={(e) => e.key === 'Enter' && onStep(last)}>
            <span className="an-move-no">{game.status === 'won' ? <Icon name="target" size={16} /> : <Icon name="x-circle" size={16} />}</span>
            <div className="an-move-body">
              <strong>{game.path[last]}</strong>
              <span className="small muted">
                {' '}
                {game.status === 'won'
                  ? '— target reached'
                  : finalD
                    ? `— ended ${formatDist(finalD)} ${clicksWord(finalD)} from ${analysis?.goals[last] ?? game.puzzle.target}`
                    : '— final page'}
              </span>
            </div>
          </div>
        </li>
      </ol>
    </section>
  );
}
