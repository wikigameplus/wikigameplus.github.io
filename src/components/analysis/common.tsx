// Small shared pieces of the analysis report.

import { useSyncExternalStore } from 'react';
import { GRADE_LABEL } from '../../lib/analysis/grade';
import { wikiUrl } from '../../lib/wiki/api';
import type { Dist, Grade } from '../../types';

export interface Progress {
  stage: string;
  frac: number;
}

/** Path index currently selected in the report (shared by move list, charts and replay). */
export interface StepProps {
  step: number;
  onStep: (step: number) => void;
}

export function GradeBadge({ grade }: { grade: Grade }) {
  return <span className={`grade-badge grade-${grade}`}>{GRADE_LABEL[grade]}</span>;
}

export function WikiLink({ title }: { title: string }) {
  return (
    <a href={wikiUrl(title)} target="_blank" rel="noreferrer">
      {title}
    </a>
  );
}

export function ProgressBox({ label, progress }: { label: string; progress: Progress | null }) {
  return (
    <div className="an-progress stack">
      <div className="row">
        <span className="spinner" />
        <span>
          {label}
          {progress ? <span className="muted"> — {progress.stage}</span> : null}
        </span>
      </div>
      <div className="progress">
        <div style={{ width: `${Math.round((progress?.frac ?? 0) * 100)}%` }} />
      </div>
    </div>
  );
}

/** Grade colors from CSS variables (charts can't use `var()`). */
export function gradeColors(): Record<Grade, string> {
  const css = getComputedStyle(document.documentElement);
  const v = (g: Grade) => css.getPropertyValue(`--grade-${g}`).trim();
  return {
    best: v('best'),
    good: v('good'),
    unclear: v('unclear'),
    inaccuracy: v('inaccuracy'),
    mistake: v('mistake'),
    blunder: v('blunder'),
    'missed-win': v('missed-win'),
  };
}

const darkQuery = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function subscribeScheme(cb: () => void) {
  darkQuery?.addEventListener('change', cb);
  return () => darkQuery?.removeEventListener('change', cb);
}

/** Re-renders on light/dark switches so memoized chart options pick up new theme colors. */
export function useColorScheme(): 'dark' | 'light' {
  return useSyncExternalStore(subscribeScheme, () => (darkQuery?.matches ? 'dark' : 'light'));
}

/** "7.2 s" under a minute, else "m:ss". */
export function formatSeconds(ms: number): string {
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Position on the page (0..1) as "12%". */
export function formatPos(x: number | null): string {
  return x === null ? '?' : `${Math.round(x * 100)}%`;
}

export function clicksWord(d: Dist): string {
  return d.min === 1 && d.max === 1 ? 'click' : 'clicks';
}

/** Escapes text for ECharts HTML tooltips. */
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Section label for a link ('' is the lead). */
export function sectionName(section: string | null): string {
  return section ? `“${section}”` : 'the lead';
}
