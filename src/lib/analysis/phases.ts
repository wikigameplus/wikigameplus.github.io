// Route shape: did the player zoom out to a hub and then home in on the target?
// Pure; operates on the enrichment arrays (index-aligned with the game path).
import type { PhaseReport, Strategy } from '../../types';

/** A pivot hub must have at least this many more log10 incoming links than the start. */
const HUB_MARGIN = 0.5;
/** Similarity increase that counts as "rising" after the hub. */
const RISE = 0.05;
/** "Mostly non-decreasing": total similarity drops may be at most this share of total rises. */
const DROP_TOLERANCE = 0.25;

export interface PhaseOptions {
  /** Path titles, for loop detection and the summary. */
  titles?: readonly string[];
  /** The last path page is the target (won game): it can't be the pivot and its similarity (≈1) is not the player's doing. */
  endsAtTarget?: boolean;
}

function num(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** 412 → "412", 412345 → "412k", 2_300_000 → "2.3M". */
export function compactCount(n: number): string {
  if (n < 1000) return String(Math.round(n));
  const k = Math.round(n / 1000);
  if (k < 1000) return `${k}k`;
  return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
}

const f2 = (x: number) => x.toFixed(2);

export function detectPhases(
  sim: readonly (number | null)[],
  inDegree: readonly (number | null)[],
  pathLength: number,
  opts: PhaseOptions = {},
): PhaseReport {
  const n = Math.max(0, pathLength);
  const last = n - 1;
  const endsAtTarget = (opts.endsAtTarget ?? false) && n > 1;
  const s = (i: number) => num(sim[i]);
  const hub = (i: number) => {
    const d = num(inDegree[i]);
    return d === null || d < 0 ? null : Math.log10(d + 1);
  };
  const report = (strategy: Strategy, summary: string, pivot: number | null = null, gain: number | null = null): PhaseReport => ({
    strategy,
    pivot,
    zoomOut: pivot === null ? null : [0, pivot],
    homeIn: pivot === null ? null : [pivot, last],
    homeInSimGain: gain,
    summary,
  });

  if (n <= 2) {
    const summary =
      n <= 1
        ? 'No moves were made.'
        : endsAtTarget
          ? 'You reached the target in a single click.'
          : 'Only one move was made, too short to show a strategy.';
    return report('instant', summary);
  }

  // Pivot: the most hub-like page (the target itself excluded), clearly bigger than the start.
  const candEnd = endsAtTarget ? last - 1 : last;
  let pivot: number | null = null;
  let best = -1;
  let bestH = -Infinity;
  let minH = Infinity;
  let known = 0;
  for (let i = 0; i <= candEnd; i++) {
    const h = hub(i);
    if (h === null) continue;
    known++;
    minH = Math.min(minH, h);
    if (h > bestH) {
      bestH = h;
      best = i;
    }
  }
  if (known >= 2 && best > 0 && bestH - (hub(0) ?? minH) >= HUB_MARGIN) pivot = best;

  // Similarity of the player's last own page (the target's ≈1 says nothing about the route).
  const simEnd = endsAtTarget ? last - 1 : last;
  const loops = opts.titles ? new Set(opts.titles.slice(0, n)).size < Math.min(n, opts.titles.length) : false;

  const hubName = (i: number) => {
    const title = opts.titles?.[i];
    const d = num(inDegree[i]);
    const name = title ? `the hub "${title}"` : 'a hub';
    return d === null ? name : `${name} (${compactCount(d)} incoming links)`;
  };

  if (pivot !== null) {
    const sp = s(pivot);
    const se = s(simEnd);
    const gain = sp !== null && se !== null ? se - sp : null;
    const after: number[] = [];
    for (let i = pivot + 1; i <= last; i++) {
      const v = s(i) ?? (i === last && endsAtTarget ? 1 : null);
      if (v !== null) after.push(v);
    }
    const rises =
      sp !== null
        ? after.some((v) => v >= sp + RISE)
        : endsAtTarget || (after.length >= 2 && after[after.length - 1] >= after[0] + RISE);
    const climb = `You climbed to ${hubName(pivot)} at step ${pivot}`;
    if (rises) {
      let tail: string;
      if (sp !== null && se !== null && simEnd > pivot) {
        let peak = -Infinity;
        for (let i = pivot + 1; i <= simEnd; i++) peak = Math.max(peak, s(i) ?? -Infinity);
        tail =
          se >= sp
            ? `, then homed in: similarity to the target rose from ${f2(sp)} to ${f2(se)}.`
            : peak > sp
              ? `, then homed in: similarity to the target peaked at ${f2(peak)} (${f2(sp)} at the hub).`
              : `, then reached the target although similarity dipped from ${f2(sp)} to ${f2(se)} after the hub.`;
      } else if (endsAtTarget && simEnd === pivot) {
        tail = ', then jumped straight to the target.';
      } else {
        tail = endsAtTarget ? ', then homed in on the target.' : ', then homed in.';
      }
      return report('hub-first', climb + tail, pivot, gain);
    }
    return report('wandering', `${climb}, but similarity to the target did not rise afterwards.`, pivot, gain);
  }

  // No hub climb: judge the similarity trend over the player's own pages.
  const seq: number[] = [];
  for (let i = 0; i <= simEnd; i++) {
    const v = s(i);
    if (v !== null) seq.push(v);
  }
  if (seq.length < 2) {
    const summary = loops
      ? 'You revisited pages along the way; similarity and hub-size data were too sparse to say more.'
      : 'Similarity and hub-size data were unavailable, so the shape of the route could not be determined.';
    return report('wandering', summary);
  }
  let up = 0;
  let down = 0;
  for (let i = 1; i < seq.length; i++) {
    const d = seq[i] - seq[i - 1];
    if (d > 0) up += d;
    else down -= d;
  }
  const first = seq[0];
  const end = seq[seq.length - 1];
  if (!loops && up > 0 && down <= DROP_TOLERANCE * up && end > first) {
    return report(
      'direct',
      `You stayed on course without detouring through a big hub: similarity to the target rose from ${f2(first)} to ${f2(end)}.`,
    );
  }
  const lo = Math.min(...seq);
  const hi = Math.max(...seq);
  const trend =
    up === 0
      ? `similarity to the target never rose (${f2(first)} → ${f2(end)}).`
      : `similarity to the target went up and down between ${f2(lo)} and ${f2(hi)}.`;
  const lead = loops ? 'You revisited pages and the route had no clear direction' : 'The route had no clear direction';
  return report('wandering', `${lead}: ${trend}`);
}
