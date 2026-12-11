// Topic classification of articles via Wikidata "instance of" (P31), plus the batched
// title-query and per-key cache helpers shared by the enrichment pipeline.
import type { TopicDomain, TopicInfo } from '../../types';
import { db, DAY } from '../db';
import { chunk, queryAll, wikidataApi, type Params, type QueryPage, type QueryResponse } from '../wiki/api';

const BATCH = 50;

/**
 * Per-key cache over a batch fetch: returns cached values younger than `ttlMs` and calls
 * `fetchMissing` once for the rest. Keys absent from its result are neither cached nor returned.
 */
export async function cachedBatch<T>(
  prefix: string,
  keys: string[],
  ttlMs: number,
  fetchMissing: (missing: string[]) => Promise<Map<string, T>>,
): Promise<Map<string, T>> {
  const unique = [...new Set(keys)];
  const out = new Map<string, T>();
  if (unique.length === 0) return out;
  const rows = await db.cache.bulkGet(unique.map((k) => prefix + k));
  const now = Date.now();
  const missing: string[] = [];
  unique.forEach((k, i) => {
    const row = rows[i];
    // Cached values were stored from this function with the same T.
    if (row && now - row.ts < ttlMs) out.set(k, row.value as T);
    else missing.push(k);
  });
  if (missing.length === 0) return out;
  const fetched = await fetchMissing(missing);
  for (const [k, v] of fetched) out.set(k, v);
  await db.cache.bulkPut([...fetched].map(([k, value]) => ({ key: prefix + k, value, ts: now })));
  return out;
}

/**
 * Runs a `prop=` query over titles in batches of 50 (following redirects and continuation).
 * Maps every requested title to `pick(page)`; missing pages and pages without a value map to null.
 */
export async function queryTitles<P extends QueryPage, T>(
  titles: string[],
  params: Params,
  pick: (page: P) => T | null | undefined,
  signal?: AbortSignal,
): Promise<Map<string, T | null>> {
  const out = new Map<string, T | null>();
  for (const batch of chunk([...new Set(titles)], BATCH)) {
    await queryAll<QueryResponse<P>>(
      { titles: batch.join('|'), redirects: true, ...params },
      (json) => {
        const q = json.query ?? {};
        const back = new Map<string, string>();
        for (const n of q.normalized ?? []) back.set(n.to, n.from);
        for (const r of q.redirects ?? []) back.set(r.to, r.from);
        for (const p of q.pages ?? []) {
          const value = p.missing || p.invalid ? null : pick(p);
          if (value === undefined || value === null) continue;
          // Credit the value to the canonical title and every requested alias that led to it.
          let t: string | undefined = p.title;
          for (let hops = 0; t !== undefined && hops < 4; hops++) {
            out.set(t, value);
            t = back.get(t);
          }
        }
      },
      { signal, maxRequests: 10 },
    );
    for (const t of batch) if (!out.has(t)) out.set(t, null);
  }
  return out;
}

const DOMAIN_QIDS: Record<Exclude<TopicDomain, 'Other'>, string[]> = {
  Person: ['Q5'],
  Place: [
    'Q515', 'Q6256', 'Q3624078', 'Q486972', 'Q1549591', 'Q82794', 'Q8502', 'Q4022', 'Q23397',
    'Q35657', 'Q5119', 'Q1637706', 'Q3957', 'Q532', 'Q15284',
  ],
  Organism: ['Q16521', 'Q7432'],
  'Creative work': [
    'Q11424', 'Q7725634', 'Q482994', 'Q134556', 'Q5398426', 'Q7889', 'Q571', 'Q3305213',
    'Q47461344', 'Q105543609', 'Q2188189',
  ],
  Organization: ['Q43229', 'Q4830453', 'Q891723', 'Q3918', 'Q476028', 'Q7278', 'Q163740', 'Q783794'],
  Event: ['Q1190554', 'Q198', 'Q178561', 'Q1656682', 'Q13406554', 'Q18669875', 'Q645883'],
  Science: ['Q11173', 'Q11344', 'Q12136', 'Q8054', 'Q7187', 'Q11190', 'Q79529', 'Q113145171', 'Q12140'],
  Concept: [
    'Q34770', 'Q9174', 'Q151885', 'Q11862829', 'Q1047113', 'Q17737', 'Q2996394', 'Q7397', 'Q12737077',
  ],
};

const DOMAIN_OF = new Map<string, TopicDomain>(
  Object.entries(DOMAIN_QIDS).flatMap(([domain, qids]) => qids.map((q): [string, TopicDomain] => [q, domain as TopicDomain])),
);

/** Domain of the first "instance of" value that maps to one, else 'Other'. */
export function domainOf(p31: readonly string[]): TopicDomain {
  for (const q of p31) {
    const d = DOMAIN_OF.get(q);
    if (d) return d;
  }
  return 'Other';
}

interface PagePropsPage extends QueryPage {
  pageprops?: { wikibase_item?: string };
}

interface WdClaim {
  rank: 'preferred' | 'normal' | 'deprecated';
  mainsnak: { snaktype: string; datavalue?: { value: { id?: string } } };
}

interface WdEntity {
  id?: string;
  missing?: string;
  claims?: Record<string, WdClaim[]>;
  labels?: Record<string, { value: string }>;
}

interface WdResponse {
  entities?: Record<string, WdEntity>;
}

const RANK_ORDER: Record<WdClaim['rank'], number> = { preferred: 0, normal: 1, deprecated: 2 };

/** "instance of" ids per entity, preferred rank first, deprecated dropped. */
async function fetchInstanceOf(qids: string[], signal?: AbortSignal): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const batch of chunk(qids, BATCH)) {
    const json = await wikidataApi<WdResponse>(
      { action: 'wbgetentities', ids: batch.join('|'), props: 'claims' },
      signal,
    );
    for (const [key, e] of Object.entries(json.entities ?? {})) {
      const ids = (e.claims?.P31 ?? [])
        .filter((c) => c.rank !== 'deprecated')
        .sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank])
        .flatMap((c) => (c.mainsnak.datavalue?.value.id ? [c.mainsnak.datavalue.value.id] : []));
      out.set(key, ids);
      if (e.id && e.id !== key) out.set(e.id, ids);
    }
    for (const q of batch) if (!out.has(q)) out.set(q, []);
  }
  return out;
}

async function fetchLabels(qids: string[], signal?: AbortSignal): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  for (const batch of chunk(qids, BATCH)) {
    const json = await wikidataApi<WdResponse>(
      { action: 'wbgetentities', ids: batch.join('|'), props: 'labels', languages: 'en' },
      signal,
    );
    for (const [key, e] of Object.entries(json.entities ?? {})) out.set(key, e.labels?.en?.value ?? null);
    for (const q of batch) if (!out.has(q)) out.set(q, null);
  }
  return out;
}

/** Topic (first P31 label + coarse domain) per title, index-aligned with `titles`. */
export async function fetchTopics(
  titles: string[],
  opts: { signal?: AbortSignal; onProgress?: (frac: number) => void } = {},
): Promise<TopicInfo[]> {
  const { signal, onProgress } = opts;
  onProgress?.(0);
  const qidOf = await cachedBatch('wd-item:', titles, 7 * DAY, (missing) =>
    queryTitles<PagePropsPage, string>(
      missing,
      { prop: 'pageprops', ppprop: 'wikibase_item' },
      (p) => p.pageprops?.wikibase_item,
      signal,
    ),
  );
  onProgress?.(1 / 3);

  const qids = [...new Set([...qidOf.values()].filter((q): q is string => q !== null))];
  const p31Of = await cachedBatch('wd-p31:', qids, 7 * DAY, (missing) => fetchInstanceOf(missing, signal));
  onProgress?.(2 / 3);

  const firstP31 = [...new Set(qids.flatMap((q) => p31Of.get(q)?.slice(0, 1) ?? []))];
  const labelOf = await cachedBatch('wd-label:', firstP31, 30 * DAY, (missing) => fetchLabels(missing, signal));
  onProgress?.(1);

  return titles.map((title) => {
    const qid = qidOf.get(title) ?? null;
    const p31 = (qid && p31Of.get(qid)) || [];
    return {
      title,
      qid,
      label: p31.length > 0 ? (labelOf.get(p31[0]) ?? null) : null,
      domain: domainOf(p31),
    };
  });
}
