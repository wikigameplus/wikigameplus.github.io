// Reading behaviour derived from per-move telemetry (pure, no I/O).

import { ALL_REGIONS, type Analysis, type Game, type Grade, type LinkRegion, type MoveAnalysis } from '../../types';

/** Grades that count as a "bad" move for hesitation detection. */
const BAD_GRADES: Partial<Record<Grade, true>> = { inaccuracy: true, mistake: true, blunder: true, 'missed-win': true };

export interface StepReading {
  /** Move index; the page read is `game.path[step]`. */
  step: number;
  title: string;
  dwellMs: number;
  /** Max scroll depth reached (0..1). */
  scrollMax: number;
  firstScrollMs: number | null;
  /** Region of the clicked link, null for Back moves. */
  region: LinkRegion | null;
  section: string | null;
  /** Vertical position of the clicked link (0..1 of the article), when measured. */
  posPct: number | null;
  viaBack: boolean;
  grade: Grade | null;
  /** Position of the highest-placed best alternative (0..1) when a better link was missed and its position is known. */
  bestAltPos: number | null;
  /** Long dwell (> 2× median) followed by a bad move. */
  hesitation: boolean;
}

export interface ReadingStats {
  steps: StepReading[];
  /** Link clicks per region (Back moves excluded). */
  regionCounts: Record<LinkRegion, number>;
  backCount: number;
  /** Share of link clicks taken from the lead section (null without link clicks). */
  leadShare: number | null;
  /** Mean vertical position (0..1) of your clicked links. */
  avgClickPos: number | null;
  /** Mean vertical position (0..1) of the best alternatives you missed. */
  avgMissedBestPos: number | null;
  /** Among moves where both positions are known: share where the best alternative sat above your click. */
  missedAboveShare: number | null;
  medianDwell: number;
  totalDwell: number;
  /** Mean max scroll depth (0..1). */
  avgScroll: number | null;
  hesitations: number;
}

function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Highest-placed (smallest position) alternative among those with the best distance. */
function bestAlternativePos(m: MoveAnalysis | undefined): number | null {
  if (!m?.alternatives.length) return null;
  const bestMax = Math.min(...m.alternatives.map((a) => a.d.max));
  let pos: number | null = null;
  for (const a of m.alternatives) {
    if (a.d.max !== bestMax || a.posPct === null) continue;
    if (pos === null || a.posPct < pos) pos = a.posPct;
  }
  return pos;
}

export function readingStats(game: Game, analysis: Analysis | null): ReadingStats {
  const byIndex = new Map<number, MoveAnalysis>();
  for (const m of analysis?.moves ?? []) byIndex.set(m.i, m);

  const medianDwell = median(game.moves.map((m) => m.dwellMs));
  const regionCounts = Object.fromEntries(ALL_REGIONS.map((r) => [r, 0])) as Record<LinkRegion, number>;
  let backCount = 0;

  const steps = game.moves.map((m): StepReading => {
    const ma = byIndex.get(m.i);
    const grade = ma?.grade ?? null;
    if (m.viaBack) backCount++;
    else if (m.linkRegion) regionCounts[m.linkRegion]++;
    return {
      step: m.i,
      title: m.from,
      dwellMs: m.dwellMs,
      scrollMax: m.scrollMax,
      firstScrollMs: m.firstScrollMs,
      region: m.linkRegion,
      section: m.linkSection,
      posPct: m.viaBack ? null : m.linkPosPct,
      viaBack: m.viaBack,
      grade,
      bestAltPos: m.viaBack ? null : bestAlternativePos(ma),
      hesitation: medianDwell > 0 && m.dwellMs > 2 * medianDwell && grade !== null && BAD_GRADES[grade] === true,
    };
  });

  const linkClicks = ALL_REGIONS.reduce((s, r) => s + regionCounts[r], 0);
  const both = steps.filter((s) => s.posPct !== null && s.bestAltPos !== null);

  return {
    steps,
    regionCounts,
    backCount,
    leadShare: linkClicks ? regionCounts.lead / linkClicks : null,
    avgClickPos: mean(steps.flatMap((s) => (s.posPct === null ? [] : [s.posPct]))),
    avgMissedBestPos: mean(steps.flatMap((s) => (s.bestAltPos === null ? [] : [s.bestAltPos]))),
    missedAboveShare: both.length ? both.filter((s) => s.bestAltPos! < s.posPct!).length / both.length : null,
    medianDwell,
    totalDwell: game.moves.reduce((s, m) => s + m.dwellMs, 0),
    avgScroll: mean(game.moves.map((m) => m.scrollMax)),
    hesitations: steps.filter((s) => s.hesitation).length,
  };
}
