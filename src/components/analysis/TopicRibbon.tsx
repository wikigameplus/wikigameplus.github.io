import type { Enrichment, Game, TopicDomain } from '../../types';
import { Icon, type IconName } from '../Icon';
import type { StepProps } from './common';

const DOMAIN_COLOR: Record<TopicDomain, string> = {
  Person: 'var(--c1)',
  Place: 'var(--c3)',
  Organism: 'var(--c5)',
  'Creative work': 'var(--c4)',
  Organization: 'var(--c2)',
  Event: 'var(--c6)',
  Science: 'var(--grade-good)',
  Concept: 'var(--warn)',
  Other: 'var(--muted)',
};

const DOMAIN_ICON: Record<TopicDomain, IconName> = {
  Person: 'user',
  Place: 'pin',
  Organism: 'leaf',
  'Creative work': 'image',
  Organization: 'building',
  Event: 'calendar',
  Science: 'flask',
  Concept: 'bulb',
  Other: 'dot',
};

export function TopicRibbon({ game, enrichment, step, onStep }: { game: Game; enrichment: Enrichment | undefined } & StepProps) {
  if (!enrichment) {
    return (
      <section className="card">
        <h2>Topic drift</h2>
        <p className="muted small">Waiting for topic data…</p>
      </section>
    );
  }
  const topics = enrichment.topics;
  const switches = topics.reduce((s, tp, k) => s + (k > 0 && tp.domain !== topics[k - 1].domain ? 1 : 0), 0);
  const present = [...new Set(topics.map((tp) => tp.domain))];
  const first = topics[0];
  const last = topics[topics.length - 1];

  return (
    <section className="card">
      <h2>Topic drift</h2>
      {first && last ? (
        <p className="small muted">
          From <Icon name={DOMAIN_ICON[first.domain]} size={13} /> {first.label ?? first.domain} to <Icon name={DOMAIN_ICON[last.domain]} size={13} />{' '}
          {last.label ?? last.domain}
          {' — '}
          {switches === 0 ? 'you never left the topic area.' : `${switches} topic switch${switches === 1 ? '' : 'es'} along the way.`}
        </p>
      ) : null}
      <div className="an-ribbon">
        {topics.map((tp, k) => (
          <button
            key={k}
            className={`an-ribbon-block${k === step ? ' selected' : ''}`}
            style={{ background: DOMAIN_COLOR[tp.domain] }}
            title={`${k}. ${game.path[k] ?? tp.title}\n${tp.domain}${tp.label ? ` — ${tp.label}` : ''}`}
            onClick={() => onStep(k)}
          >
            <span className="an-ribbon-icon"><Icon name={DOMAIN_ICON[tp.domain]} size={16} /></span>
            <span className="an-ribbon-title">{tp.title}</span>
            <span className="an-ribbon-label">{tp.label ?? tp.domain}</span>
          </button>
        ))}
      </div>
      <div className="row small an-legend">
        {present.map((d) => (
          <span key={d} className="row">
            <span className="an-swatch" style={{ background: DOMAIN_COLOR[d] }} /> {d}
          </span>
        ))}
      </div>
    </section>
  );
}
