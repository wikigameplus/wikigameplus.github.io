import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GRADE_LABEL } from '../../lib/analysis/grade';
import { Icon } from '../Icon';
import { formatDist } from '../../lib/format';
import { REGION_LABELS } from '../../lib/rules';
import { parsePage } from '../../lib/wiki/api';
import { processArticle } from '../../lib/wiki/article';
import type { Analysis, Game, Grade, ProcessedArticle } from '../../types';
import { formatPos, GradeBadge, type StepProps, WikiLink } from './common';
import '../../styles/article.css';

/** Fetched revisions, keyed `title@revId` (in-memory for the session). */
const revisions = new Map<string, Promise<ProcessedArticle>>();

function loadRevision(title: string, revId: number | undefined): Promise<ProcessedArticle> {
  const key = `${title}@${revId ?? 'latest'}`;
  let p = revisions.get(key);
  if (!p) {
    p = parsePage(title, revId ? { oldid: revId } : {}).then(processArticle);
    p.catch(() => revisions.delete(key));
    revisions.set(key, p);
  }
  return p;
}

const MARK_CLASSES = ['wg-clicked', 'wg-alt'];

interface Loaded {
  key: string;
  article: ProcessedArticle;
}

export function Replay({ game, analysis, step, onStep }: { game: Game; analysis: Analysis | null } & StepProps) {
  const title = game.path[step];
  const revId = game.pages[title]?.revId;
  const key = `${title}@${revId ?? 'latest'}`;
  const move = game.moves[step];
  const ma = analysis?.moves[step];
  const last = game.path.length - 1;

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const marked = useRef<Element[]>([]);

  useEffect(() => {
    let live = true;
    loadRevision(title, revId).then(
      (article) => live && setLoaded({ key, article }),
      (err: unknown) => live && setError({ key, message: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      live = false;
    };
  }, [title, revId, key, attempt]);

  const article = loaded?.key === key ? loaded.article : null;
  const failed = error?.key === key && !article ? error.message : null;

  useLayoutEffect(() => {
    const root = panel.current;
    if (!root || !article) return;
    for (const el of marked.current) {
      el.classList.remove(...MARK_CLASSES, ...[...el.classList].filter((c) => c.startsWith('grade-')));
      el.removeAttribute('title');
    }
    marked.current = [];
    const mark = (i: number, cls: string, grade: Grade | null, tip: string) => {
      const el = root.querySelector(`[data-wg="${i}"]`);
      if (!el) return null;
      el.classList.add(cls);
      if (grade) el.classList.add(`grade-${grade}`);
      el.setAttribute('title', tip);
      marked.current.push(el);
      return el;
    };

    let focus: Element | null = null;
    if (ma && !move?.viaBack) {
      for (const alt of ma.alternatives) {
        const g: Grade = alt.d.max === 0 ? 'missed-win' : alt.d.max <= ma.best.max ? 'best' : 'good';
        const el = mark(
          alt.i,
          'wg-alt',
          g,
          `${alt.canonical}: ${alt.d.max === 0 ? 'the goal itself' : `${formatDist(alt.d)} from ${ma.goal}`} — better than your click (${formatDist(ma.dTo)})`,
        );
        focus ??= el;
      }
    }
    if (move && move.linkIndex !== null) {
      const tip = `Your click → ${move.to}${ma ? ` (${GRADE_LABEL[ma.grade]}, d ${formatDist(ma.dTo)})` : ''}`;
      focus = mark(move.linkIndex, 'wg-clicked', ma?.grade ?? null, tip) ?? focus;
    }

    if (focus) {
      const top = root.scrollTop + focus.getBoundingClientRect().top - root.getBoundingClientRect().top - root.clientHeight / 3;
      root.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    } else {
      root.scrollTo({ top: 0 });
    }
  }, [article, move, ma]);

  const onKey = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === 'ArrowLeft' && step > 0) onStep(step - 1);
    if (e.key === 'ArrowRight' && step < last) onStep(step + 1);
  };

  return (
    <section className="card an-replay" onKeyDown={onKey}>
      <div className="row">
        <h2>Replay</h2>
        <span className="spacer" />
        <button className="btn" disabled={step === 0} onClick={() => onStep(step - 1)} aria-label="Previous step">
          <Icon name="chevron-left" />
        </button>
        <span className="small muted">
          {step} / {last}
        </span>
        <button className="btn" disabled={step === last} onClick={() => onStep(step + 1)} aria-label="Next step">
          <Icon name="chevron-right" />
        </button>
      </div>
      <input
        className="an-slider"
        type="range"
        min={0}
        max={last}
        value={step}
        onChange={(e) => onStep(Number(e.target.value))}
        aria-label="Replay step"
        disabled={last === 0}
      />
      <div className="an-replay-caption small">
        {move ? (
          move.viaBack ? (
            <span>
              On <strong>{move.from}</strong> you went <strong><Icon name="undo" size={13} /> Back</strong> to {move.to}
              {ma ? <> <GradeBadge grade={ma.grade} /></> : null}
            </span>
          ) : (
            <span>
              On <strong>{move.from}</strong> you clicked <mark className="an-clicked-chip">“{move.anchorText ?? move.to}”</mark> →{' '}
              <strong>{move.to}</strong>
              {move.linkRegion ? <span className="muted"> · {REGION_LABELS[move.linkRegion]}</span> : null}
              {move.linkPosPct !== null ? <span className="muted"> · at {formatPos(move.linkPosPct)}</span> : null}
              {ma ? <> <GradeBadge grade={ma.grade} /></> : null}
            </span>
          )
        ) : (
          <span>
            Final page: <strong>{title}</strong>
            {game.status === 'won' ? <> — target reached <Icon name="target" size={13} /></> : ''}
          </span>
        )}{' '}
        <WikiLink title={title} />
        {revId ? null : <span className="muted"> (current revision — the snapshot id was not recorded)</span>}
      </div>
      {ma?.alternatives.length && !move?.viaBack ? (
        <div className="row small an-replay-legend">
          <span>
            <span className="an-key wg-clicked" /> your click
          </span>
          <span>
            <span className="an-key wg-alt grade-best" /> best available
          </span>
          <span>
            <span className="an-key wg-alt grade-good" /> also better
          </span>
          {ma.alternatives.some((a) => a.d.max === 0) ? (
            <span>
              <span className="an-key wg-alt grade-missed-win" /> the goal itself
            </span>
          ) : null}
          <span className="muted">Hover a highlighted link for details.</span>
        </div>
      ) : null}
      <div className="an-replay-panel" ref={panel} tabIndex={0}>
        {article ? (
          <div className="wiki-html an-replay-article" dangerouslySetInnerHTML={{ __html: article.html }} />
        ) : failed ? (
          <div className="row">
            <span className="error">Could not load this revision: {failed}</span>
            <button className="btn" onClick={() => setAttempt((a) => a + 1)}>
              Retry
            </button>
          </div>
        ) : (
          <div className="row muted">
            <span className="spinner" /> Loading {title}…
          </div>
        )}
      </div>
    </section>
  );
}
