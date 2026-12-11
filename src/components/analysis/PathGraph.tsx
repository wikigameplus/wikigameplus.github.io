import { useCallback, useMemo } from 'react';
import type { ECElementEvent } from 'echarts/core';
import { chartTheme, EChart } from '../EChart';
import { GRADE_LABEL } from '../../lib/analysis/grade';
import { formatDist } from '../../lib/format';
import type { Analysis, Game, Grade } from '../../types';
import { esc, gradeColors, useColorScheme } from './common';

const NEIGHBOURS_PER_PAGE = 4;

/** Category indices (order of the `categories` array below). */
const CAT_PATH = 0;
const CAT_OPTIMAL = 1;
const CAT_NEIGHBOUR = 2;
const CAT_GOAL = 3;

interface NodeInfo {
  name: string;
  category: number;
  steps: number[];
  grade: Grade | null;
  note: string[];
}

interface EdgeInfo {
  source: string;
  target: string;
  kind: 'path' | 'optimal' | 'neighbour';
  moves: number[];
  grade: Grade | null;
  alsoOptimal: boolean;
}

const short = (s: string) => (s.length > 24 ? `${s.slice(0, 22)}…` : s);

export function PathGraph({ game, analysis, onStep }: { game: Game; analysis: Analysis; onStep: (step: number) => void }) {
  const scheme = useColorScheme();

  const option = useMemo(() => {
    const t = chartTheme();
    const gc = gradeColors();
    const goals = new Set([...game.puzzle.rules.checkpoints, game.puzzle.target]);
    const nodes = new Map<string, NodeInfo>();
    const node = (name: string, category: number): NodeInfo => {
      let n = nodes.get(name);
      if (!n) {
        n = { name, category: goals.has(name) ? CAT_GOAL : category, steps: [], grade: null, note: [] };
        nodes.set(name, n);
      } else if (category < n.category && n.category !== CAT_GOAL) {
        n.category = category;
      }
      return n;
    };
    const edges = new Map<string, EdgeInfo>();

    game.path.forEach((title, k) => {
      const n = node(title, CAT_PATH);
      n.steps.push(k);
      if (k > 0) n.grade = analysis.moves[k - 1]?.grade ?? n.grade;
    });
    game.moves.forEach((m, k) => {
      const key = `${m.from}>${m.to}`;
      const e = edges.get(key);
      const grade = analysis.moves[k]?.grade ?? null;
      if (e) e.moves.push(k + 1);
      else edges.set(key, { source: m.from, target: m.to, kind: 'path', moves: [k + 1], grade, alsoOptimal: false });
    });

    for (const o of analysis.optimal) {
      if (!o.path) continue;
      for (let j = 0; j + 1 < o.path.length; j++) {
        node(o.path[j], CAT_OPTIMAL);
        node(o.path[j + 1], CAT_OPTIMAL);
        const key = `${o.path[j]}>${o.path[j + 1]}`;
        const e = edges.get(key);
        if (e) e.alsoOptimal = true;
        else edges.set(key, { source: o.path[j], target: o.path[j + 1], kind: 'optimal', moves: [], grade: null, alsoOptimal: true });
      }
    }

    const perPage = new Map<string, number>();
    for (const ma of analysis.moves) {
      for (const alt of ma.alternatives) {
        if (alt.d.min !== 1 || alt.d.max !== 1) continue;
        const count = perPage.get(ma.from) ?? 0;
        if (count >= NEIGHBOURS_PER_PAGE) break;
        const key = `${ma.from}>${alt.canonical}`;
        if (edges.has(key)) continue;
        perPage.set(ma.from, count + 1);
        const n = node(alt.canonical, CAT_NEIGHBOUR);
        n.note.push(`1 click from ${ma.goal}; linked from ${ma.from} in ${alt.section || 'the lead'}`);
        node(ma.goal, CAT_GOAL);
        edges.set(key, { source: ma.from, target: alt.canonical, kind: 'neighbour', moves: [], grade: null, alsoOptimal: false });
        const toGoal = `${alt.canonical}>${ma.goal}`;
        if (!edges.has(toGoal)) {
          edges.set(toGoal, { source: alt.canonical, target: ma.goal, kind: 'neighbour', moves: [], grade: null, alsoOptimal: false });
        }
      }
    }

    const start = game.path[0];
    const catColor = [t.accent, t.good, t.muted, t.warn];
    const data = [...nodes.values()].map((n) => {
      const visited = n.steps.length > 0;
      const color = n.name === start ? t.accent : n.grade ? gc[n.grade] : catColor[n.category];
      const size = n.category === CAT_GOAL ? 26 : visited ? 20 : n.category === CAT_OPTIMAL ? 14 : 9;
      const d = visited ? analysis.dByStep[n.steps[n.steps.length - 1]] : null;
      return {
        name: n.name,
        category: n.category,
        step: visited ? n.steps[0] : null,
        symbol: n.category === CAT_GOAL ? 'diamond' : 'circle',
        symbolSize: size,
        value: n.steps.length,
        itemStyle: {
          color,
          opacity: n.category === CAT_NEIGHBOUR ? 0.45 : 1,
          borderColor: visited ? t.fg : t.surface,
          borderWidth: visited ? 1.5 : 1,
        },
        label: {
          show: n.category !== CAT_NEIGHBOUR,
          position: 'right',
          color: n.category === CAT_OPTIMAL ? t.muted : t.fg,
          fontSize: 11,
          formatter: visited ? `${n.steps.join(',')} · ${short(n.name)}` : short(n.name),
        },
        tip: [
          `<b>${esc(n.name)}</b>`,
          visited ? `Visited at step ${n.steps.join(', ')}` : '',
          d ? `d = ${formatDist(d)}` : '',
          n.grade ? `Arrived by: ${GRADE_LABEL[n.grade]}` : '',
          n.category === CAT_OPTIMAL ? 'On an optimal path' : '',
          ...n.note.map(esc),
        ]
          .filter(Boolean)
          .join('<br/>'),
      };
    });

    const links = [...edges.values()].map((e) => ({
      source: e.source,
      target: e.target,
      symbol: ['none', e.kind === 'neighbour' ? 'none' : 'arrow'],
      symbolSize: 8,
      lineStyle:
        e.kind === 'path'
          ? { color: e.grade ? gc[e.grade] : t.accent, width: 2.5, opacity: 0.9, type: 'solid', curveness: 0.12 }
          : e.kind === 'optimal'
            ? { color: t.good, width: 2, opacity: 0.8, type: 'dashed', curveness: 0.12 }
            : { color: t.muted, width: 1, opacity: 0.3, type: 'dotted', curveness: 0 },
      tip:
        e.kind === 'path'
          ? `Move ${e.moves.join(', ')}: ${esc(e.source)} → ${esc(e.target)}${e.grade ? ` (${GRADE_LABEL[e.grade]})` : ''}${e.alsoOptimal ? '<br/>On an optimal path' : ''}`
          : e.kind === 'optimal'
            ? `Optimal: ${esc(e.source)} → ${esc(e.target)}`
            : `${esc(e.source)} → ${esc(e.target)}`,
    }));

    return {
      legend: {
        top: 0,
        textStyle: { color: t.muted },
        data: ['Your path', 'Optimal path', 'One click from goal', 'Goal'],
      },
      tooltip: { trigger: 'item', formatter: (p: { data?: { tip?: string } }) => p.data?.tip ?? '' },
      series: [
        {
          type: 'graph',
          layout: 'force',
          roam: true,
          draggable: true,
          top: 36,
          force: { repulsion: 260, edgeLength: [40, 120], gravity: 0.08, layoutAnimation: true },
          categories: [
            { name: 'Your path', itemStyle: { color: t.accent } },
            { name: 'Optimal path', itemStyle: { color: t.good } },
            { name: 'One click from goal', itemStyle: { color: t.muted } },
            { name: 'Goal', itemStyle: { color: t.warn } },
          ],
          data,
          links,
          emphasis: { focus: 'adjacency', label: { show: true } },
          lineStyle: { opacity: 0.8 },
        },
      ],
    };
  }, [game, analysis, scheme]);

  const onClick = useCallback(
    (p: ECElementEvent) => {
      const step = p.dataType === 'node' ? (p.data as { step?: number | null } | null)?.step : null;
      if (typeof step === 'number') onStep(step);
    },
    [onStep],
  );

  return (
    <section className="card">
      <h2>Path graph</h2>
      <p className="small muted">
        Your path (numbered, colored by grade), optimal routes (dashed) and up to {NEIGHBOURS_PER_PAGE} better links per
        page that were one click from the goal (faint). Drag to rearrange, scroll to zoom, click a page to inspect it.
      </p>
      <EChart option={option} height={460} onClick={onClick} />
    </section>
  );
}
