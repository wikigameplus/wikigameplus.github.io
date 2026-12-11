// Pure crowd statistics over a board's results (no Firebase imports, unit-tested).

export type ResultStatus = 'won' | 'lost' | 'abandoned';

/** The subset of a board result the crowd statistics need. */
export interface CrowdResult {
  uid: string;
  status: ResultStatus;
  clicks: number;
  timeMs: number;
  /** path[0] = start, last = final page (target when won). */
  path: string[];
  valid: boolean;
  accuracy: number | null;
  optimal: number | null;
}

export interface HistBin {
  label: string;
  /** Inclusive lower bound. */
  min: number;
  /** Exclusive upper bound (Infinity for the overflow bin). */
  max: number;
  count: number;
}

export interface SankeyNode {
  /** Unique node id `${step}:${title}` so the graph stays acyclic. */
  name: string;
  step: number;
  title: string;
  /** Number of players passing through. */
  value: number;
}

export interface SankeyLink {
  source: string;
  target: string;
  value: number;
}

export interface HubStat {
  title: string;
  /** Players who visited the page. */
  players: number;
  /** Share of all counted players. */
  share: number;
  /** Win rate among those players. */
  winRate: number;
}

export interface MissedShortcut {
  title: string;
  /** Players who stood on the page (goal one click away) and clicked elsewhere. */
  missed: number;
  /** Players who stood on the page at all. */
  visited: number;
}

export interface Percentile {
  /** Share of other finishers you beat on clicks (ties count half), 0..1. */
  clicks: number;
  /** Share of other finishers you beat on time (ties count half), 0..1. */
  time: number;
  /** 1-based rank among finishers by clicks then time. */
  rank: number;
  of: number;
}

export interface CrowdStats {
  players: number;
  finishers: number;
  winRate: number;
  /** Results that failed the client-side hop check (excluded from routes/hubs). */
  invalid: number;
  medianClicks: number | null;
  medianTimeMs: number | null;
  medianAccuracy: number | null;
  clickHist: HistBin[];
  timeHist: HistBin[];
  /** Optimal clicks used for the measured difficulty (caller's or crowd-reported). */
  optimal: number | null;
  /** median clicks of finishers / optimal clicks. */
  difficulty: number | null;
  me: Percentile | null;
  sankey: { nodes: SankeyNode[]; links: SankeyLink[] };
  hubs: HubStat[];
  missedShortcuts: MissedShortcut[];
}

export interface CrowdOptions {
  /** Puzzle target; paths are read up to its first occurrence. */
  target: string;
  /** Your uid, to compute your percentile. */
  uid?: string | null;
  /** Optimal clicks start → target, when known exactly. */
  optimal?: number | null;
  /** True when `title` links directly to the target (goal one click away). */
  linksToGoal?: (title: string) => boolean;
  /** Distinct titles kept per Sankey step; the rest merge into 'Other'. */
  topPerStep?: number;
  /** Sankey depth (number of steps after the start). */
  maxSteps?: number;
  maxHubs?: number;
}

export const OTHER = 'Other';

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Share of `others` that `mine` beats (lower is better); ties count half. */
function beatShare(mine: number, others: number[]): number {
  if (!others.length) return 1;
  let score = 0;
  for (const o of others) score += o > mine ? 1 : o === mine ? 0.5 : 0;
  return score / others.length;
}

/** One bin per click count up to `cap`, then a `cap+` overflow bin. */
export function clickHistogram(clicks: number[], cap = 15): HistBin[] {
  if (!clicks.length) return [];
  const lo = Math.min(...clicks);
  const hi = Math.min(Math.max(...clicks), cap);
  const bins: HistBin[] = [];
  for (let c = lo; c <= hi; c++) {
    const overflow = c === cap;
    bins.push({ label: overflow ? `${c}+` : String(c), min: c, max: overflow ? Infinity : c + 1, count: 0 });
  }
  for (const c of clicks) bins[Math.min(c, hi) - lo].count++;
  return bins;
}

const TIME_STEPS_MS = [5e3, 10e3, 15e3, 30e3, 60e3, 120e3, 300e3, 600e3, 1800e3];

function timeLabel(ms: number): string {
  if (ms < 60e3) return `${ms / 1000}s`;
  const m = ms / 60e3;
  return Number.isInteger(m) ? `${m}m` : `${Math.floor(m)}m${Math.round((m % 1) * 60)}s`;
}

/** Fixed-width time bins (nice width so there are at most ~`maxBins`), with an overflow bin. */
export function timeHistogram(times: number[], maxBins = 12): HistBin[] {
  if (!times.length) return [];
  // Ignore the slowest 5% when choosing the range so one AFK player doesn't flatten the chart.
  const sorted = [...times].sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const width = TIME_STEPS_MS.find((w) => Math.ceil((p95 + 1) / w) <= maxBins) ?? TIME_STEPS_MS.at(-1)!;
  const n = Math.max(1, Math.ceil((p95 + 1) / width));
  const bins: HistBin[] = [];
  for (let k = 0; k < n; k++) {
    bins.push({ label: `${timeLabel(k * width)}–${timeLabel((k + 1) * width)}`, min: k * width, max: (k + 1) * width, count: 0 });
  }
  if (sorted.at(-1)! >= n * width) bins.push({ label: `${timeLabel(n * width)}+`, min: n * width, max: Infinity, count: 0 });
  for (const t of times) bins[Math.min(Math.floor(t / width), bins.length - 1)].count++;
  return bins;
}

/** Path up to (and including) the first time the target is reached. */
function routeOf(r: CrowdResult, target: string): string[] {
  const end = r.path.indexOf(target);
  return end >= 0 ? r.path.slice(0, end + 1) : r.path;
}

/**
 * Step-indexed Sankey of the most common routes. Node `${k}:${title}` is the page
 * reached after k clicks; per step only the `topN` most visited titles are kept, the
 * rest merge into `${k}:Other`. Routes stop at the target or after `maxSteps` clicks.
 */
export function routeSankey(
  routes: string[][],
  target: string,
  topN = 5,
  maxSteps = 8,
): { nodes: SankeyNode[]; links: SankeyLink[] } {
  const counts: Map<string, number>[] = [];
  for (const route of routes) {
    for (let k = 0; k < Math.min(route.length, maxSteps + 1); k++) {
      const m = (counts[k] ??= new Map());
      m.set(route[k], (m.get(route[k]) ?? 0) + 1);
    }
  }
  const kept = counts.map((m) => {
    const top = [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, topN);
    const set = new Set(top.map(([t]) => t));
    // The target is always shown so finishing routes stay recognizable.
    if (m.has(target)) set.add(target);
    return set;
  });
  const label = (k: number, title: string) => (kept[k].has(title) ? title : OTHER);

  const nodes = new Map<string, SankeyNode>();
  const links = new Map<string, SankeyLink>();
  for (const route of routes) {
    const len = Math.min(route.length, maxSteps + 1);
    for (let k = 0; k < len; k++) {
      const title = label(k, route[k]);
      const name = `${k}:${title}`;
      const node = nodes.get(name);
      if (node) node.value++;
      else nodes.set(name, { name, step: k, title, value: 1 });
      if (k === 0) continue;
      const source = `${k - 1}:${label(k - 1, route[k - 1])}`;
      const key = `${source}\u0000${name}`;
      const link = links.get(key);
      if (link) link.value++;
      else links.set(key, { source, target: name, value: 1 });
    }
  }
  return { nodes: [...nodes.values()], links: [...links.values()] };
}

export function crowdStats(results: CrowdResult[], opts: CrowdOptions): CrowdStats {
  const { target, uid = null, linksToGoal, topPerStep = 5, maxSteps = 8, maxHubs = 10 } = opts;
  const finished = results.filter((r) => r.status === 'won');
  const clicks = finished.map((r) => r.clicks);
  const times = finished.map((r) => r.timeMs);
  const accuracies = results.flatMap((r) => (r.accuracy === null ? [] : [r.accuracy]));

  const optimal = opts.optimal ?? median(results.flatMap((r) => (r.optimal === null ? [] : [r.optimal])));
  const medianClicks = median(clicks);
  const difficulty = optimal && medianClicks !== null ? medianClicks / optimal : null;

  let me: Percentile | null = null;
  const mine = uid ? results.find((r) => r.uid === uid) : undefined;
  if (mine?.status === 'won') {
    const others = finished.filter((r) => r.uid !== uid);
    const better = others.filter((r) => r.clicks < mine.clicks || (r.clicks === mine.clicks && r.timeMs < mine.timeMs));
    me = {
      clicks: beatShare(mine.clicks, others.map((r) => r.clicks)),
      time: beatShare(mine.timeMs, others.map((r) => r.timeMs)),
      rank: better.length + 1,
      of: finished.length,
    };
  }

  const valid = results.filter((r) => r.valid && r.path.length > 0);
  const routes = valid.map((r) => routeOf(r, target));
  const start = routes[0]?.[0];

  // Hubs: intermediate pages, counted once per player.
  const hubCounts = new Map<string, { players: number; wins: number }>();
  for (let j = 0; j < valid.length; j++) {
    const won = valid[j].status === 'won';
    for (const title of new Set(routes[j])) {
      if (title === target || title === start) continue;
      const h = hubCounts.get(title) ?? { players: 0, wins: 0 };
      h.players++;
      if (won) h.wins++;
      hubCounts.set(title, h);
    }
  }
  const hubs = [...hubCounts]
    .filter(([, h]) => h.players >= 2 || valid.length < 4)
    .sort((a, b) => b[1].players - a[1].players || a[0].localeCompare(b[0]))
    .slice(0, maxHubs)
    .map(([title, h]) => ({ title, players: h.players, share: h.players / valid.length, winRate: h.wins / h.players }));

  // Missed shortcuts: stood on a page linking to the target, then clicked something else.
  const missed = new Map<string, MissedShortcut>();
  if (linksToGoal) {
    const memo = new Map<string, boolean>();
    const links = (t: string) => {
      let v = memo.get(t);
      if (v === undefined) memo.set(t, (v = linksToGoal(t)));
      return v;
    };
    for (const route of routes) {
      const visited = new Set<string>();
      const missedHere = new Set<string>();
      for (let k = 0; k < route.length - 1; k++) {
        const title = route[k];
        if (title === target || !links(title)) continue;
        visited.add(title);
        if (route[k + 1] !== target) missedHere.add(title);
      }
      for (const t of visited) {
        const m = missed.get(t) ?? { title: t, missed: 0, visited: 0 };
        m.visited++;
        if (missedHere.has(t)) m.missed++;
        missed.set(t, m);
      }
    }
  }
  const missedShortcuts = [...missed.values()]
    .filter((m) => m.missed > 0)
    .sort((a, b) => b.missed - a.missed || b.missed / b.visited - a.missed / a.visited || a.title.localeCompare(b.title));

  return {
    players: results.length,
    finishers: finished.length,
    winRate: results.length ? finished.length / results.length : 0,
    invalid: results.length - valid.length,
    medianClicks,
    medianTimeMs: median(times),
    medianAccuracy: median(accuracies),
    clickHist: clickHistogram(clicks),
    timeHist: timeHistogram(times),
    optimal,
    difficulty,
    me,
    sankey: routeSankey(routes, target, topPerStep, maxSteps),
    hubs,
    missedShortcuts,
  };
}
