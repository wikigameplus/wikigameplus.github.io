// Tier A distance engine on the live MediaWiki API.
//
// For a goal G we build a backward index:
//   L1 = articles linking to G (directly or through a redirect)       → d = 1
//   L2 = articles linking to some L1 article (budgeted, maybe partial) → d = 2
// Membership is exact evidence; non-membership is only evidence when the
// layer is complete. Distances are intervals ({min, max}) so partial
// knowledge propagates honestly: d(P) = 1 + min over P's outlinks.

import type { Dist, PageRecord } from '../../types';
import { cached, DAY } from '../db';
import { api, chunk, queryAll, resolveTitles, type QueryPage, type QueryResponse } from '../wiki/api';

const L1_MAX_REQUESTS = 40; // 20k backlinks
const L2_MAX_REQUESTS = 80;
const L2_MAX_L1_SIZE = 3000;

export interface BackwardIndex {
  goal: string;
  l1: Set<string>;
  l1Complete: boolean;
  /** L2 article → an L1 article it links to (for path reconstruction). Null when not attempted. */
  l2: Map<string, string> | null;
  l2Complete: boolean;
}

export const EXACT = (d: number): Dist => ({ min: d, max: d });
export const UNKNOWN: Dist = { min: 1, max: Infinity };

interface BacklinksResponse {
  continue?: Record<string, string>;
  query?: { backlinks?: { title: string; redirect?: boolean; redirlinks?: { title: string }[] }[] };
}

interface LinksherePage extends QueryPage {
  linkshere?: { title: string; redirect?: boolean }[];
}

async function fetchL1(goal: string, signal?: AbortSignal): Promise<Pick<BackwardIndex, 'l1' | 'l1Complete'>> {
  const l1 = new Set<string>();
  const complete = await queryAll<BacklinksResponse>(
    { list: 'backlinks', bltitle: goal, blnamespace: 0, bllimit: 'max', blredirect: true },
    (json) => {
      for (const b of json.query?.backlinks ?? []) {
        if (b.redirect) for (const r of b.redirlinks ?? []) l1.add(r.title);
        else l1.add(b.title);
      }
    },
    { maxRequests: L1_MAX_REQUESTS, signal },
  );
  l1.delete(goal);
  return { l1, l1Complete: complete };
}

/** Pages linking to any of `targets` (directly or via redirects), up to a request budget. */
async function fetchL2(
  l1: Set<string>,
  signal: AbortSignal | undefined,
  onProgress?: (frac: number) => void,
): Promise<{ l2: Map<string, string>; complete: boolean }> {
  const l2 = new Map<string, string>();
  let budget = L2_MAX_REQUESTS;
  let complete = true;
  // Redirect pages found along the way: redirect title → article it points to.
  const redirects = new Map<string, string>();
  const run = async (titles: string[], resolveVia: (title: string) => string) => {
    const batches = chunk(titles, 50);
    for (let b = 0; b < batches.length; b++) {
      if (budget <= 0) {
        complete = false;
        return;
      }
      const done = await queryAll<QueryResponse<LinksherePage>>(
        { prop: 'linkshere', titles: batches[b].join('|'), lhnamespace: 0, lhlimit: 'max', lhprop: 'title|redirect' },
        (json) => {
          budget--;
          for (const page of json.query?.pages ?? []) {
            const via = resolveVia(page.title);
            for (const lh of page.linkshere ?? []) {
              if (lh.redirect) redirects.set(lh.title, via);
              else if (!l1.has(lh.title) && !l2.has(lh.title)) l2.set(lh.title, via);
            }
          }
        },
        { maxRequests: budget, signal },
      );
      if (!done) complete = false;
      onProgress?.(Math.min(1, (L2_MAX_REQUESTS - budget) / L2_MAX_REQUESTS));
    }
  };
  await run([...l1], (t) => t);
  if (redirects.size) await run([...redirects.keys()], (t) => redirects.get(t) ?? t);
  return { l2, complete };
}

const memIndex = new Map<string, Promise<BackwardIndex>>();

/** Backward index for `goal`; L2 only when requested and L1 is complete and small enough. */
export function getBackwardIndex(
  goal: string,
  opts: { withL2: boolean; signal?: AbortSignal; onProgress?: (frac: number) => void },
): Promise<BackwardIndex> {
  const key = `${goal}|${opts.withL2 ? 2 : 1}`;
  const hit = memIndex.get(key);
  if (hit) return hit;
  const p = cached<BackwardIndex>(`backward:${key}`, 3 * DAY, async () => {
    const { l1, l1Complete } = opts.withL2
      ? await getBackwardIndex(goal, { withL2: false, signal: opts.signal })
      : await fetchL1(goal, opts.signal);
    if (!opts.withL2 || !l1Complete || l1.size > L2_MAX_L1_SIZE) {
      return { goal, l1, l1Complete, l2: null, l2Complete: false };
    }
    const { l2, complete } = await fetchL2(l1, opts.signal, opts.onProgress);
    return { goal, l1, l1Complete, l2, l2Complete: complete };
  });
  memIndex.set(key, p);
  p.catch(() => memIndex.delete(key));
  return p;
}

/** Canonical (redirect-resolved) target title for every link index on a page. */
export async function canonicalLinks(record: PageRecord, signal?: AbortSignal): Promise<string[]> {
  const redirectTitles = record.links.filter((l) => l.redirect).map((l) => l.title);
  const map = await cached<Map<string, string | null>>(
    `canon:${record.title}:${record.revId}`,
    30 * DAY,
    () => resolveTitles(redirectTitles, signal),
  );
  return record.links.map((l) => (l.redirect ? (map.get(l.title) ?? l.title) : l.title));
}

/** Outlinks (canonical articles) of a page we never rendered (e.g. an unvisited checkpoint). */
export function fetchOutlinks(title: string, signal?: AbortSignal): Promise<string[]> {
  return cached<string[]>(`outlinks:${title}`, 7 * DAY, async () => {
    const out = new Set<string>();
    await queryAll<QueryResponse>(
      { generator: 'links', titles: title, gplnamespace: 0, gpllimit: 'max', redirects: true },
      (json) => {
        for (const p of json.query?.pages ?? []) if (!p.missing) out.add(p.title);
      },
      { maxRequests: 10, signal },
    );
    return [...out];
  });
}

interface RedirectsPage extends QueryPage {
  redirects?: { title: string }[];
}

/** Titles (canonical + up to 49 redirects) that count as a link to `goal`. */
function goalAliases(goal: string, signal?: AbortSignal): Promise<string[]> {
  return cached<string[]>(`aliases:${goal}`, 7 * DAY, async () => {
    const json = await api<QueryResponse<RedirectsPage>>(
      { action: 'query', prop: 'redirects', titles: goal, rdnamespace: 0, rdlimit: 49 },
      signal,
    );
    return [goal, ...(json.query?.pages?.[0]?.redirects ?? []).map((r) => r.title)];
  });
}

interface LinksPage extends QueryPage {
  links?: { title: string }[];
}

/**
 * Exact "does X link to goal" for each candidate, used when L1 is truncated.
 * Matches redirects of the goal too (up to 49 of them).
 */
export async function linksToGoal(
  candidates: string[],
  goal: string,
  signal?: AbortSignal,
): Promise<Set<string>> {
  const aliases = await goalAliases(goal, signal);
  const yes = new Set<string>();
  for (const batch of chunk([...new Set(candidates)], 50)) {
    const hits = await cached<string[]>(`linksto:${goal}:${batch.join('|')}`, 3 * DAY, async () => {
      const found: string[] = [];
      await queryAll<QueryResponse<LinksPage>>(
        { prop: 'links', titles: batch.join('|'), pltitles: aliases.join('|'), plnamespace: 0, pllimit: 'max' },
        (json) => {
          for (const p of json.query?.pages ?? []) if (p.links?.length) found.push(p.title);
        },
        { maxRequests: 5, signal },
      );
      return found;
    });
    for (const h of hits) yes.add(h);
  }
  return yes;
}

/**
 * Distance knowledge about arbitrary articles relative to one goal.
 * `verifiedL1` holds extra exact d=1 facts gathered with `linksToGoal`.
 */
export class DistanceOracle {
  readonly verifiedL1 = new Set<string>();
  readonly verifiedNotL1 = new Set<string>();
  /** Exact or bounded distances of pages whose outlinks we inspected. */
  readonly pageDist = new Map<string, Dist>();

  constructor(readonly index: BackwardIndex) {}

  get goal(): string {
    return this.index.goal;
  }

  /** Distance of an article from what the backward index alone knows. */
  dist(title: string): Dist {
    if (title === this.goal) return EXACT(0);
    const known = this.pageDist.get(title);
    if (known) return known;
    const { l1, l1Complete, l2, l2Complete } = this.index;
    if (l1.has(title) || this.verifiedL1.has(title)) return EXACT(1);
    const notL1 = l1Complete || this.verifiedNotL1.has(title);
    if (l2?.has(title) && notL1) return EXACT(2);
    if (l2?.has(title)) return { min: 1, max: 2 };
    if (notL1 && l2Complete) return { min: 3, max: Infinity };
    return { min: notL1 ? 2 : 1, max: Infinity };
  }

  /** Makes d=1 membership exact for `titles` when L1 is truncated. */
  async verify(titles: string[], signal?: AbortSignal): Promise<void> {
    if (this.index.l1Complete) return;
    const unknown = titles.filter(
      (t) => t !== this.goal && !this.index.l1.has(t) && !this.verifiedL1.has(t) && !this.verifiedNotL1.has(t),
    );
    if (!unknown.length) return;
    const yes = await linksToGoal(unknown, this.goal, signal);
    for (const t of unknown) (yes.has(t) ? this.verifiedL1 : this.verifiedNotL1).add(t);
  }

  /** d(page) = 1 + min d(outlink); records the result for later `dist` calls. */
  distFromOutlinks(title: string, outlinks: string[]): Dist {
    if (title === this.goal) return EXACT(0);
    let min = Infinity;
    let max = Infinity;
    for (const o of outlinks) {
      const d = this.dist(o);
      min = Math.min(min, d.min);
      max = Math.min(max, d.max);
    }
    const own = this.dist(title);
    const d: Dist = outlinks.length
      ? { min: Math.max(own.min, 1 + min), max: Math.min(own.max, 1 + max) }
      : own;
    if (d.min > d.max) d.min = d.max; // stale caches can disagree; trust the upper bound
    this.pageDist.set(title, d);
    return d;
  }

  /** One shortest path from `title` (whose outlinks are known) when distance is exact and ≤ 3. */
  shortestPath(title: string, outlinks: string[]): { path: string[] | null; firstSteps: number | null } {
    const d = this.distFromOutlinks(title, outlinks);
    if (d.min !== d.max || d.max > 3) return { path: null, firstSteps: null };
    if (d.max === 0) return { path: [title], firstSteps: 0 };
    if (d.max === 1) return { path: [title, this.goal], firstSteps: 1 };
    const steps = [...new Set(outlinks)].filter((o) => {
      const od = this.dist(o);
      return od.min === od.max && od.max === d.max - 1;
    });
    if (!steps.length) return { path: null, firstSteps: null };
    const first = steps[0];
    if (d.max === 2) return { path: [title, first, this.goal], firstSteps: steps.length };
    const mid = this.index.l2?.get(first);
    return { path: mid ? [title, first, mid, this.goal] : null, firstSteps: steps.length };
  }
}

/** Fast distance for in-game hints: exact 1/2, otherwise ≥3 (or ≥2 when uncertain). */
export async function quickDistance(goal: string, record: PageRecord, signal?: AbortSignal): Promise<Dist> {
  if (record.title === goal) return EXACT(0);
  const [index, outlinks] = await Promise.all([
    getBackwardIndex(goal, { withL2: false, signal }),
    canonicalLinks(record, signal),
  ]);
  if (outlinks.includes(goal)) return EXACT(1);
  const oracle = new DistanceOracle(index);
  await oracle.verify(outlinks, signal);
  return oracle.distFromOutlinks(record.title, outlinks);
}
