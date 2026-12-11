import { useCallback, useMemo } from 'react';
import type { ECElementEvent } from 'echarts/core';
import { chartTheme, EChart } from '../EChart';
import { GRADE_LABEL } from '../../lib/analysis/grade';
import { formatDist } from '../../lib/format';
import type { Analysis, Dist, Game } from '../../types';
import { esc, gradeColors, type StepProps, useColorScheme } from './common';

/** Distance an optimal player would have at each step (segments chained through checkpoints). */
function idealLine(optimal: Dist[]): number[] {
  const out: number[] = [];
  for (const d of optimal) {
    const n = Number.isFinite(d.max) ? d.max : d.min;
    for (let t = 0; t < n; t++) out.push(n - t);
  }
  out.push(0);
  return out;
}

export function DistanceChart({ game, analysis, step, onStep }: { game: Game; analysis: Analysis } & StepProps) {
  const scheme = useColorScheme();
  const n = game.path.length;

  const option = useMemo(() => {
    const t = chartTheme();
    const gc = gradeColors();
    const ds = analysis.dByStep;
    const ideal = analysis.optimal.length ? idealLine(analysis.optimal.map((o) => o.d)) : [];
    const len = Math.max(n, ideal.length);
    const finite = [...ds.flatMap((d) => [d.min, d.max]), ...ideal].filter(Number.isFinite);
    const cap = Math.max(1, ...finite) + 1;
    const unbounded = ds.some((d) => d.max === Infinity);
    const categories = Array.from({ length: len }, (_, k) => String(k));
    const gradeAt = (k: number) => (k > 0 ? analysis.moves[k - 1]?.grade : undefined);

    const checkpoints = ds.flatMap((_, k) =>
      k > 0 && analysis.goals[k] !== analysis.goals[k - 1]
        ? [{ xAxis: String(k), label: { formatter: `✓ ${game.path[k]}`, color: t.muted }, lineStyle: { color: t.good } }]
        : [],
    );

    return {
      grid: { left: 44, right: 20, top: 36, bottom: 34 },
      legend: { top: 0, textStyle: { color: t.muted }, data: ['You', 'Optimal', 'Uncertainty'] },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'line' },
        formatter: (ps: { dataIndex: number }[]) => {
          const k = ps[0]?.dataIndex ?? 0;
          if (k >= n) return `Step ${k}<br/>Optimal: ${ideal[k] ?? '—'}`;
          const g = gradeAt(k);
          return [
            `<b>${k}. ${esc(game.path[k])}</b>`,
            `d = ${formatDist(ds[k])} to ${esc(analysis.goals[k])}`,
            ideal[k] !== undefined ? `Optimal at this step: ${ideal[k]}` : '',
            g ? `Move ${k}: ${GRADE_LABEL[g]}` : '',
          ]
            .filter(Boolean)
            .join('<br/>');
        },
      },
      xAxis: {
        type: 'category',
        data: categories,
        name: 'step',
        nameLocation: 'middle',
        nameGap: 22,
        axisLine: { lineStyle: { color: t.border } },
        axisLabel: { color: t.muted },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: cap,
        interval: 1,
        name: 'clicks to goal',
        nameTextStyle: { color: t.muted },
        splitLine: { lineStyle: { color: t.border, opacity: 0.5 } },
        axisLabel: { color: t.muted, formatter: (v: number) => (unbounded && v === cap ? `${cap}+` : String(v)) },
      },
      series: [
        {
          name: 'range-base',
          type: 'bar',
          stack: 'range',
          silent: true,
          barWidth: 8,
          itemStyle: { color: 'transparent' },
          data: ds.map((d) => (d.min === d.max ? '-' : d.min)),
          tooltip: { show: false },
        },
        {
          name: 'Uncertainty',
          type: 'bar',
          stack: 'range',
          barWidth: 8,
          itemStyle: { color: t.muted, opacity: 0.35, borderRadius: 4 },
          data: ds.map((d) => (d.min === d.max ? '-' : Math.min(d.max, cap) - d.min)),
          label: {
            show: true,
            position: 'top',
            color: t.muted,
            fontSize: 10,
            formatter: (p: { dataIndex: number }) => {
              const d = ds[p.dataIndex];
              return d.min !== d.max ? formatDist(d) : '';
            },
          },
        },
        {
          name: 'Optimal',
          type: 'line',
          data: ideal,
          symbol: 'none',
          lineStyle: { type: 'dashed', color: t.good, width: 2 },
          itemStyle: { color: t.good },
          z: 1,
        },
        {
          name: 'You',
          type: 'line',
          data: ds.map((d, k) => {
            const g = gradeAt(k);
            const selected = k === step;
            return {
              value: d.min,
              symbolSize: selected ? 18 : 11,
              itemStyle: {
                color: g ? gc[g] : t.accent,
                borderColor: selected ? t.fg : t.surface,
                borderWidth: selected ? 3 : 1,
              },
            };
          }),
          symbol: 'circle',
          lineStyle: { color: t.accent, width: 2.5 },
          itemStyle: { color: t.accent },
          z: 3,
          markLine: {
            symbol: 'none',
            silent: true,
            lineStyle: { type: 'dotted' },
            data: [
              ...checkpoints,
              { xAxis: String(step), label: { show: false }, lineStyle: { color: t.accent, opacity: 0.4, type: 'solid', width: 6 } },
            ],
          },
        },
      ],
    };
    // `scheme` re-reads CSS colors on light/dark switch.
  }, [analysis, game, n, step, scheme]);

  const onClick = useCallback(
    (p: ECElementEvent) => {
      if (p.dataIndex < n) onStep(p.dataIndex);
    },
    [n, onStep],
  );

  return (
    <section className="card">
      <h2>Distance to goal</h2>
      <p className="small muted">
        The “temperature curve”: how many clicks you were from the goal at each step, against an optimal run. Bars show
        uncertainty where the exact distance is unknown. Click a point to inspect that step.
      </p>
      <EChart option={option} height={300} onClick={onClick} />
    </section>
  );
}
