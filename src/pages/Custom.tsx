import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { useNavigate, useSearchParams } from 'react-router';
import { RuleEditor } from '../components/RuleEditor';
import { TitleSearch } from '../components/TitleSearch';
import { randomArticle } from '../lib/puzzles';
import { decodePuzzle, DEFAULT_RULES, describeRules, encodePuzzle } from '../lib/rules';
import { normalizeTitle, resolveTitles } from '../lib/wiki/api';
import type { Puzzle, Ruleset } from '../types';
import '../styles/pages.css';

export function Custom() {
  const [params] = useSearchParams();
  const seed = params.get('seed');
  // Re-mount the editor when a different seed is opened.
  return <CustomEditor key={seed ?? ''} seed={seed} />;
}

type Field = 'start' | 'target';

const lower = (s: string) => normalizeTitle(s).toLowerCase();

function validate(start: string, target: string, rules: Ruleset): string[] {
  const errors: string[] = [];
  if (!start.trim()) errors.push('Pick a start article.');
  if (!target.trim()) errors.push('Pick a target article.');
  if (start.trim() && target.trim() && lower(start) === lower(target)) errors.push('Start and target must be different articles.');
  if (!rules.regions.length) errors.push('Allow at least one link region.');
  const ends = new Set([lower(start), lower(target)]);
  if (rules.checkpoints.some((c) => ends.has(lower(c)))) errors.push('Checkpoints must differ from the start and the target.');
  const required = new Set([...ends, ...rules.checkpoints.map(lower)]);
  const clash = rules.bannedTitles.find((t) => required.has(lower(t)));
  if (clash) errors.push(`"${clash}" is forbidden but is the start, the target or a checkpoint.`);
  const minClicks = rules.checkpoints.length + 1;
  if (rules.clickLimit !== null && rules.clickLimit < minClicks) {
    errors.push(`The click limit must be at least ${minClicks} to pass every checkpoint.`);
  }
  if (rules.exactClicks !== null) {
    if (rules.exactClicks < minClicks) errors.push(`Exact clicks must be at least ${minClicks} to pass every checkpoint.`);
    if (rules.clickLimit !== null && rules.exactClicks > rules.clickLimit) errors.push('Exact clicks cannot exceed the click limit.');
  }
  return errors;
}

function shareUrl(puzzle: Puzzle): string {
  return `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}/play?seed=${encodePuzzle(puzzle)}`;
}

function CustomEditor({ seed }: { seed: string | null }) {
  const navigate = useNavigate();
  const [initial] = useState(() => (seed ? decodePuzzle(seed) : null));
  const [start, setStart] = useState(initial?.start ?? '');
  const [target, setTarget] = useState(initial?.target ?? '');
  const [rules, setRules] = useState<Ruleset>(initial?.rules ?? { ...DEFAULT_RULES });
  const [rolling, setRolling] = useState<Field | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; copied: boolean } | null>(null);
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => () => ctrl.current?.abort(), []);

  const errors = validate(start, target, rules);
  const shownErrors = submitted ? errors : errors.filter((e) => e.startsWith('Start and target'));

  const edit = (fn: () => void) => {
    fn();
    setProblem(null);
    setLink(null);
  };

  const roll = async (field: Field) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setRolling(field);
    setProblem(null);
    try {
      const other = field === 'start' ? target : start;
      let title: string | null = null;
      for (let i = 0; i < 3 && (!title || lower(title) === lower(other)); i++) title = await randomArticle(20, c.signal);
      if (!title) throw new Error('No suitable random article found, try again.');
      edit(() => (field === 'start' ? setStart(title) : setTarget(title)));
    } catch (e) {
      if (!c.signal.aborted) setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      if (ctrl.current === c) setRolling(null);
    }
  };

  /** Validates, resolves titles to canonical articles and returns the puzzle (or null with errors shown). */
  const build = async (): Promise<Puzzle | null> => {
    setSubmitted(true);
    setProblem(null);
    if (errors.length) return null;
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setBusy(true);
    try {
      const wanted = [start, target, ...rules.checkpoints].map(normalizeTitle);
      const resolved = await resolveTitles(wanted, c.signal);
      const missing = wanted.filter((t) => !resolved.get(t));
      if (missing.length) {
        setProblem(`No English Wikipedia article named ${missing.map((t) => `"${t}"`).join(', ')}.`);
        return null;
      }
      const canon = (t: string) => resolved.get(normalizeTitle(t)) ?? t;
      const puzzle: Puzzle = {
        start: canon(start),
        target: canon(target),
        rules: { ...rules, checkpoints: rules.checkpoints.map(canon) },
      };
      const err = validate(puzzle.start, puzzle.target, puzzle.rules);
      if (err.length) {
        setProblem(`After resolving redirects: ${err.join(' ')}`);
        return null;
      }
      setStart(puzzle.start);
      setTarget(puzzle.target);
      setRules(puzzle.rules);
      return puzzle;
    } catch (e) {
      if (!c.signal.aborted) setProblem(`Could not reach Wikipedia: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    } finally {
      if (ctrl.current === c) setBusy(false);
    }
  };

  const play = async () => {
    const puzzle = await build();
    if (puzzle) navigate(`/play?seed=${encodePuzzle(puzzle)}`);
  };

  const copy = async () => {
    const puzzle = await build();
    if (!puzzle) return;
    const url = shareUrl(puzzle);
    let copied = false;
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      // Clipboard blocked (permissions/insecure context): the link is shown for manual copying.
    }
    setLink({ url, copied });
  };

  const ruleLines = describeRules(rules);

  return (
    <div className="page custom-page">
      <h1>Custom game</h1>
      <p className="muted">Pick any two articles, bend the rules, and share the puzzle as a link. Everyone who opens it plays the same board.</p>
      {seed && !initial && <p className="error">That puzzle link is broken or incomplete — starting from scratch.</p>}

      <div className="custom-layout">
        <div className="stack">
          <section className="card stack">
            <h2>Route</h2>
            <div className="endpoint">
              <label className="field-label" htmlFor="custom-start">
                Start article
              </label>
              <div className="row nowrap">
                <TitleSearch id="custom-start" value={start} onChange={(v) => edit(() => setStart(v))} placeholder="e.g. Banana" autoFocus={!initial} />
                <button type="button" className="btn icon-btn" title="Random start" aria-label="Random start" disabled={rolling !== null} onClick={() => roll('start')}>
                  {rolling === 'start' ? <span className="spinner" /> : <Icon name="dice" />}
                </button>
              </div>
            </div>
            <div className="row">
              <button
                type="button"
                className="link-btn small"
                onClick={() =>
                  edit(() => {
                    setStart(target);
                    setTarget(start);
                  })
                }
              >
                <Icon name="swap" size={14} /> Swap
              </button>
            </div>
            <div className="endpoint">
              <label className="field-label" htmlFor="custom-target">
                Target article
              </label>
              <div className="row nowrap">
                <TitleSearch id="custom-target" value={target} onChange={(v) => edit(() => setTarget(v))} placeholder="e.g. Philosophy" />
                <button type="button" className="btn icon-btn" title="Random target" aria-label="Random target" disabled={rolling !== null} onClick={() => roll('target')}>
                  {rolling === 'target' ? <span className="spinner" /> : <Icon name="dice" />}
                </button>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="row">
              <h2>Rules</h2>
              <span className="spacer" />
              <button type="button" className="link-btn small" onClick={() => edit(() => setRules({ ...DEFAULT_RULES }))}>
                Reset to standard
              </button>
            </div>
            <RuleEditor rules={rules} onChange={(r) => edit(() => setRules(r))} />
          </section>
        </div>

        <aside className="card stack custom-summary">
          <h2>Summary</h2>
          <p className="route-line">
            <strong>{start.trim() || '?'}</strong> → <strong>{target.trim() || '?'}</strong>
          </p>
          {ruleLines.length ? (
            <ul className="rule-lines">
              {ruleLines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          ) : (
            <p className="muted small">Standard rules.</p>
          )}
          {shownErrors.length > 0 && (
            <ul className="error small errors">
              {shownErrors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
          {problem && <p className="error small">{problem}</p>}
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={play}>
              {busy ? <span className="spinner" /> : <Icon name="play" size={14} />} Play
            </button>
            <button type="button" className="btn" disabled={busy} onClick={copy}>
              <Icon name="link" size={14} /> Copy share link
            </button>
          </div>
          {link && (
            <div className="stack share-box">
              <span className={link.copied ? 'share-ok small' : 'muted small'}>{link.copied ? 'Link copied to clipboard.' : 'Copy this link:'}</span>
              <input type="text" readOnly value={link.url} onFocus={(e) => e.target.select()} aria-label="Share link" />
            </div>
          )}
          <p className="muted small">Shared puzzles get their own leaderboard: everyone who plays the same link is compared with each other.</p>
        </aside>
      </div>
    </div>
  );
}
