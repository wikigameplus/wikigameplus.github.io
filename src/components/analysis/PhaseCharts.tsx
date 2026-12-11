import { useCallback, useMemo } from 'react';
import type { ECElementEvent } from 'echarts/core';
import { chartTheme, EChart } from '../EChart';
import type { Enrichment, Game, Strategy } from '../../types';
import { esc, ProgressBox, type Progress, type StepProps, useColorScheme } from './common';

export const STRATEGY_LABEL: Record<Strategy, string> = {
  'hub-first': 'Zoom out → home in',
  direct: 'Direct approach',
  wandering: 'Wandering',
  instant: 'Instant',
};

const STRATEGY_HINT: Record<Strategy, string> = {
  'hub-first': 'You climbed to a well-connected hub, then narrowed down towards the target — the classic expert pattern.',
  direct: 'You headed straight for the target’s neighbourhood without a hub detour.',
  wandering: 'Neither a clear hub climb nor a steady approach — similarity to the target drifted.',
  instant: 'The target was reached in one or two clicks; there was no room for phases.',
};

const fmtNum = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1)}k` : String(Math.round(v)));

interface MarkColors {
  fg: string;
  muted: string;
  accent: string;
  good: string;
  warn: string;
}

function phaseMarks(e: Enrichment, t: MarkColors, step: number) {
  const area: [{ xAxis: string; name: string; itemStyle: { color: string; opacity: number } }, { xAxis: string }][] = [];
  if (e.phases.zoomOut) {
    area.push([
      { xAxis: String(e.phases.zoomOut[0]), name: 'Zoom out', itemStyle: { color: t.warn, opacity: 0.12 } },
      { xAxis: String(e.phases.zoomOut[1]) },
    ]);
  }
  if (e.phases.homeIn) {
    area.push([
      { xAxis: String(e.phases.homeIn[0]), name: 'Home in', itemStyle: { color: t.good, opacity: 0.12 } },
      { xAxis: String(e.phases.homeIn[1]) },
    ]);
  }
  return {
    markArea: { silent: true, label: { color: t.muted, position: 'insideTop' }, data: area },
    markLine: {
      symbol: 'none',
      silent: true,
      data: [
        ...(e.phases.pivot === null
          ? []
          : [{ xAxis: String(e.phases.pivot), label: { formatter: 'pivot', color: t.fg }, lineStyle: { color: t.warn, type: 'solid', width: 2 } }]),
        { xAxis: String(step), label: { show: false }, lineStyle: { color: t.accent, opacity: 0.35, type: 'solid', width: 6 } },
      ],
    },
  };
}

function Charts({ game, e, step, onStep }: { game: Game; e: Enrichment } & StepProps) {
  const scheme = useColorScheme();
  const n = game.path.length;
  const onClick = useCallback(
    (p: ECElementEvent) => {
      if (p.dataIndex < n) onStep(p.dataIndex);
    },
    [n, onStep],
  );

  const [simOption, hubOption] = useMemo(() => {
    const t = chartTheme();
    const categories = game.path.map((_, k) => String(k));
    const xAxis = {
      type: 'category',
      data: categories,
      axisLine: { lineStyle: { color: t.border } },
      axisLabel: { color: t.muted },
    };
    const title = (k: number) => `<b>${k}. ${esc(game.path[k])}</b>`;
    const marks = phaseMarks(e, t, step);

    const sim = {
      grid: { left: 48, right: 16, top: 20, bottom: 28 },
      tooltip: {
        trigger: 'axis',
        formatter: (ps: { dataIndex: number }[]) => {
          const k = ps[0]?.dataIndex ?? 0;
          const s = e.sim[k];
          return `${title(k)}<br/>Similarity to ${esc(game.puzzle.target)}: ${s === null || s === undefined ? '—' : s.toFixed(2)}`;
        },
      },
      xAxis,
      yAxis: {
        type: 'value',
        name: 'similarity',
        nameTextStyle: { color: t.muted },
        axisLabel: { color: t.muted },
        splitLine: { lineStyle: { color: t.border, opacity: 0.5 } },
        scale: true,
      },
      series: [
        {
          name: 'Similarity',
          type: 'line',
          smooth: 0.2,
          connectNulls: true,
          data: game.path.map((_, k) => e.sim[k] ?? '-'),
          symbolSize: (_: unknown, p: { dataIndex: number }) => (p.dataIndex === step ? 14 : 8),
          lineStyle: { color: t.series[3], width: 2.5 },
          itemStyle: { color: t.series[3] },
          areaStyle: { color: t.series[3], opacity: 0.08 },
          ...marks,
        },
      ],
    };

    const positive = (xs: (number | null)[]) => game.path.map((_, k) => (xs[k] ?? 0) > 0 ? xs[k] : '-');
    const hub = {
      grid: { left: 48, right: 16, top: 34, bottom: 28 },
      legend: { top: 0, textStyle: { color: t.muted } },
      tooltip: {
        trigger: 'axis',
        formatter: (ps: { dataIndex: number }[]) => {
          const k = ps[0]?.dataIndex ?? 0;
          const v = (xs: (number | null)[]) => (xs[k] === null || xs[k] === undefined ? '—' : fmtNum(xs[k]));
          return `${title(k)}<br/>In-links: ${v(e.inDegree)}<br/>Out-links: ${v(e.outDegree)}<br/>Daily views: ${v(e.pageviews)}`;
        },
      },
      xAxis,
      yAxis: {
        type: 'log',
        logBase: 10,
        name: 'log scale',
        nameTextStyle: { color: t.muted },
        axisLabel: { color: t.muted, formatter: fmtNum },
        splitLine: { lineStyle: { color: t.border, opacity: 0.5 } },
      },
      series: [
        {
          name: 'In-links',
          type: 'bar',
          data: positive(e.inDegree),
          barMaxWidth: 28,
          itemStyle: { color: t.series[0], opacity: 0.75, borderRadius: [3, 3, 0, 0] },
          ...marks,
        },
        {
          name: 'Out-links',
          type: 'line',
          data: positive(e.outDegree),
          connectNulls: true,
          lineStyle: { color: t.series[4], width: 2 },
          itemStyle: { color: t.series[4] },
        },
        {
          name: 'Daily views',
          type: 'line',
          data: positive(e.pageviews),
          connectNulls: true,
          lineStyle: { color: t.series[1], width: 2, type: 'dashed' },
          itemStyle: { color: t.series[1] },
        },
      ],
    };
    return [sim, hub];
  }, [e, game, step, scheme]);

  return (
    <>
      <div className="an-phase-summary">
        <span className="pill an-strategy">{STRATEGY_LABEL[e.phases.strategy]}</span>
        <p>{e.phases.summary}</p>
        <p className="small muted">
          {STRATEGY_HINT[e.phases.strategy]}
          {e.phases.homeInSimGain !== null ? ` Similarity gain while homing in: ${e.phases.homeInSimGain >= 0 ? '+' : ''}${e.phases.homeInSimGain.toFixed(2)}.` : ''}
        </p>
      </div>
      <div className="an-two">
        <div>
          <h3>Semantic similarity to the target</h3>
          <EChart option={simOption} height={240} onClick={onClick} />
        </div>
        <div>
          <h3>Hubs: links and popularity</h3>
          <EChart option={hubOption} height={240} onClick={onClick} />
        </div>
      </div>
    </>
  );
}

export function PhaseCharts({
  game,
  enrichment,
  progress,
  error,
  onRetry,
  step,
  onStep,
}: {
  game: Game;
  enrichment: Enrichment | undefined;
  progress: Progress | null;
  error: string | null;
  onRetry: () => void;
} & StepProps) {
  return (
    <section className="card">
      <h2>Zoom out → home in</h2>
      <p className="small muted">
        Strong players first climb to well-connected hubs, then home in with rising similarity to the target (West &amp;
        Leskovec, 2012). Shaded: <span className="an-swatch an-swatch-zoom" /> zoom-out phase,{' '}
        <span className="an-swatch an-swatch-home" /> home-in phase.
      </p>
      {enrichment ? (
        <Charts game={game} e={enrichment} step={step} onStep={onStep} />
      ) : error ? (
        <div className="row">
          <span className="error">Enrichment failed: {error}</span>
          <button className="btn" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : (
        <ProgressBox label="Computing semantic similarity and hub data (first run downloads a small model)" progress={progress} />
      )}
    </section>
  );
}
