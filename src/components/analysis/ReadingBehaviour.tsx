import { useCallback, useMemo } from 'react';
import type { ECElementEvent } from 'echarts/core';
import { chartTheme, EChart } from '../EChart';
import { GRADE_LABEL } from '../../lib/analysis/grade';
import { readingStats } from '../../lib/analysis/reading';
import { formatPct } from '../../lib/format';
import { REGION_LABELS } from '../../lib/rules';
import { ALL_REGIONS, type Analysis, type Game } from '../../types';
import { esc, formatPos, formatSeconds, GradeBadge, gradeColors, type StepProps, useColorScheme } from './common';

function WhereToLook({ avgClick, avgMissed, aboveShare, leadShare, analysed }: {
  avgClick: number | null;
  avgMissed: number | null;
  aboveShare: number | null;
  leadShare: number | null;
  analysed: boolean;
}) {
  const lines: string[] = [];
  if (avgClick !== null && avgMissed !== null) {
    const gap = avgMissed - avgClick;
    if (gap < -0.05) {
      lines.push(
        `The better links you missed sat higher up: on average at ${formatPos(avgMissed)} of the page, while your clicks came from ${formatPos(avgClick)}. Scan the lead and the first sections before scrolling on.`,
      );
    } else if (gap > 0.05) {
      lines.push(
        `The better links you missed sat further down: on average at ${formatPos(avgMissed)} of the page, while your clicks came from ${formatPos(avgClick)}. Reading further would have paid off.`,
      );
    } else {
      lines.push(`The better links you missed sat at about the same height as your clicks (${formatPos(avgMissed)} vs ${formatPos(avgClick)}) — it was a matter of spotting them, not of scrolling.`);
    }
  } else if (avgClick !== null) {
    lines.push(`Your clicks came on average from ${formatPos(avgClick)} down the page.`);
  }
  if (aboveShare !== null) {
    lines.push(`In ${formatPct(aboveShare)} of the moves where a better link existed, it was above the one you clicked.`);
  }
  if (leadShare !== null) lines.push(`${formatPct(leadShare)} of your clicks came from the lead section.`);
  if (analysed && avgMissed === null && avgClick !== null) lines.push('No better link with a known position was missed.');
  if (!lines.length) return null;
  return (
    <div className="an-insight">
      <h3>Where to look</h3>
      {lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
    </div>
  );
}

export function ReadingBehaviour({ game, analysis, step, onStep }: { game: Game; analysis: Analysis | null } & StepProps) {
  const scheme = useColorScheme();
  const stats = useMemo(() => readingStats(game, analysis), [game, analysis]);

  const [dwellOption, pieOption] = useMemo(() => {
    const t = chartTheme();
    const gc = gradeColors();
    const s = stats.steps;
    const dwell = {
      grid: { left: 48, right: 48, top: 34, bottom: 28 },
      legend: { top: 0, textStyle: { color: t.muted }, data: ['Dwell', 'Scroll depth'] },
      tooltip: {
        trigger: 'axis',
        formatter: (ps: { dataIndex: number }[]) => {
          const r = s[ps[0]?.dataIndex ?? 0];
          if (!r) return '';
          return [
            `<b>${r.step + 1}. ${esc(r.title)}</b>`,
            `Dwell: ${formatSeconds(r.dwellMs)}`,
            `Scrolled: ${formatPos(r.scrollMax)}`,
            r.firstScrollMs === null ? 'Never scrolled' : `First scroll after ${formatSeconds(r.firstScrollMs)}`,
            r.grade ? `Move: ${GRADE_LABEL[r.grade]}` : '',
            r.hesitation ? 'Hesitation' : '',
          ]
            .filter(Boolean)
            .join('<br/>');
        },
      },
      xAxis: {
        type: 'category',
        data: s.map((r) => String(r.step + 1)),
        name: 'move',
        nameLocation: 'middle',
        nameGap: 22,
        axisLine: { lineStyle: { color: t.border } },
        axisLabel: { color: t.muted },
      },
      yAxis: [
        {
          type: 'value',
          name: 'seconds',
          nameTextStyle: { color: t.muted },
          axisLabel: { color: t.muted },
          splitLine: { lineStyle: { color: t.border, opacity: 0.5 } },
        },
        {
          type: 'value',
          min: 0,
          max: 100,
          name: 'scroll %',
          nameTextStyle: { color: t.muted },
          axisLabel: { color: t.muted },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: 'Dwell',
          type: 'bar',
          barMaxWidth: 32,
          data: s.map((r) => ({
            value: Math.round(r.dwellMs / 100) / 10,
            itemStyle: {
              color: r.grade ? gc[r.grade] : t.accent,
              opacity: r.step === step ? 1 : 0.75,
              borderColor: r.step === step ? t.fg : 'transparent',
              borderWidth: 2,
              borderRadius: [3, 3, 0, 0],
            },
            label: { show: r.hesitation, position: 'top', formatter: 'slow', fontSize: 10 },
          })),
          markLine: {
            symbol: 'none',
            silent: true,
            label: { formatter: 'median', color: t.muted },
            lineStyle: { color: t.muted, type: 'dashed' },
            data: s.length ? [{ yAxis: Math.round(stats.medianDwell / 100) / 10 }] : [],
          },
        },
        {
          name: 'Scroll depth',
          type: 'line',
          yAxisIndex: 1,
          data: s.map((r) => Math.round(r.scrollMax * 100)),
          lineStyle: { color: t.series[4], width: 2 },
          itemStyle: { color: t.series[4] },
        },
      ],
    };

    const slices = [
      ...ALL_REGIONS.filter((r) => stats.regionCounts[r] > 0).map((r) => ({ name: REGION_LABELS[r], value: stats.regionCounts[r] })),
      ...(stats.backCount ? [{ name: 'Back button', value: stats.backCount, itemStyle: { color: t.muted } }] : []),
    ];
    const pie = {
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      series: [
        {
          type: 'pie',
          radius: ['40%', '70%'],
          itemStyle: { borderColor: t.surface, borderWidth: 2 },
          label: { color: t.fg, formatter: '{b}\n{d}%' },
          data: slices,
        },
      ],
    };
    return [dwell, pie];
  }, [stats, step, scheme]);

  const onClick = useCallback(
    (p: ECElementEvent) => {
      const r = stats.steps[p.dataIndex];
      if (r && p.seriesType !== 'pie') onStep(r.step);
    },
    [stats, onStep],
  );

  if (!game.moves.length) {
    return (
      <section className="card">
        <h2>Reading behaviour</h2>
        <p className="muted">No clicks, so there is no reading behaviour to show.</p>
      </section>
    );
  }

  const hesitations = stats.steps.filter((r) => r.hesitation);

  return (
    <section className="card stack">
      <h2>Reading behaviour</h2>
      <div className="an-stats">
        <div className="stat">
          <span className="value">{formatSeconds(stats.medianDwell)}</span>
          <span className="label">Median time per page</span>
        </div>
        <div className="stat">
          <span className="value">{formatSeconds(stats.totalDwell)}</span>
          <span className="label">Total reading</span>
        </div>
        <div className="stat">
          <span className="value">{formatPct(stats.avgScroll)}</span>
          <span className="label">Avg scroll depth</span>
        </div>
        <div className="stat">
          <span className="value">{formatPct(stats.leadShare)}</span>
          <span className="label">Clicks from lead</span>
        </div>
        <div className="stat">
          <span className="value">{stats.backCount}</span>
          <span className="label">Back</span>
        </div>
        <div className="stat">
          <span className="value">{analysis ? stats.hesitations : '…'}</span>
          <span className="label">Hesitations</span>
        </div>
      </div>

      <div className="an-two an-two-wide">
        <div>
          <h3>Time per page &amp; scroll depth</h3>
          <EChart option={dwellOption} height={260} onClick={onClick} />
        </div>
        <div>
          <h3>Where your clicks came from</h3>
          <EChart option={pieOption} height={260} />
        </div>
      </div>

      <WhereToLook
        avgClick={stats.avgClickPos}
        avgMissed={stats.avgMissedBestPos}
        aboveShare={stats.missedAboveShare}
        leadShare={stats.leadShare}
        analysed={analysis !== null}
      />

      {hesitations.length ? (
        <div>
          <h3>Hesitations</h3>
          <p className="small muted">Long stays (more than twice your median) that still ended in a bad move.</p>
          <ul className="an-hesitations">
            {hesitations.map((r) => (
              <li key={r.step}>
                <button className="an-link-btn" onClick={() => onStep(r.step)}>
                  Move {r.step + 1} on <strong>{r.title}</strong>
                </button>{' '}
                — {formatSeconds(r.dwellMs)} ({(r.dwellMs / stats.medianDwell).toFixed(1)}× median), then{' '}
                {r.grade ? <GradeBadge grade={r.grade} /> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
