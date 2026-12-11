// Thin client for the MediaWiki Action API (en.wikipedia.org) with a concurrency
// limiter and retry. Every request is a *simple* anonymous CORS GET (`origin=*`, no
// custom headers): a custom header such as Api-User-Agent forces a preflight
// round trip per URL, which roughly quadrupled article load times.

const ENDPOINT = 'https://en.wikipedia.org/w/api.php';
const WIKIDATA_ENDPOINT = 'https://www.wikidata.org/w/api.php';
const MAX_CONCURRENT = 2;

export type Params = Record<string, string | number | boolean | undefined>;

/** Fields shared by every `action=query` response we use. */
export interface QueryResponse<P = QueryPage> {
  continue?: Record<string, string>;
  query?: {
    pages?: P[];
    normalized?: { from: string; to: string }[];
    redirects?: { from: string; to: string }[];
  };
}

export interface QueryPage {
  pageid?: number;
  ns?: number;
  title: string;
  missing?: boolean;
  invalid?: boolean;
}

let active = 0;
const queue: (() => void)[] = [];

async function acquire(): Promise<void> {
  if (active < MAX_CONCURRENT) {
    active++;
    return;
  }
  const { promise, resolve } = Promise.withResolvers<void>();
  queue.push(resolve);
  await promise;
  active++;
}

function release(): void {
  active--;
  queue.shift()?.();
}

export class WikiApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

function sleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

/** `urgent` requests (articles the player is waiting for) skip the background queue. */
async function request<T>(endpoint: string, params: Params, signal?: AbortSignal, urgent = false): Promise<T> {
  const url = new URL(endpoint);
  const all: Params = { format: 'json', formatversion: 2, origin: '*', ...params };
  for (const [k, v] of Object.entries(all)) {
    if (v === undefined || v === false) continue;
    url.searchParams.set(k, v === true ? '1' : String(v));
  }
  if (!urgent) await acquire();
  try {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      let res: Response;
      try {
        res = await fetch(url, { signal });
      } catch (err) {
        if (signal?.aborted || attempt >= 3) throw err;
        await sleep(500 * 2 ** attempt);
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(retryAfter > 0 ? retryAfter * 1000 : 700 * 2 ** attempt);
        continue;
      }
      if (!res.ok) throw new WikiApiError(`HTTP ${res.status}`);
      // External JSON: callers declare the response shape they consume.
      const json = (await res.json()) as T & { error?: { code: string; info: string } };
      if (json.error) throw new WikiApiError(json.error.info, json.error.code);
      return json;
    }
  } finally {
    if (!urgent) release();
  }
}

export function api<T>(params: Params, signal?: AbortSignal, urgent = false): Promise<T> {
  return request<T>(ENDPOINT, params, signal, urgent);
}

export function wikidataApi<T>(params: Params, signal?: AbortSignal): Promise<T> {
  return request<T>(WIKIDATA_ENDPOINT, params, signal);
}

/**
 * Runs a continuable `action=query`. `onBatch` receives each response; return false to stop.
 * Returns true when the query ran to completion within `maxRequests`.
 */
export async function queryAll<T extends { continue?: Record<string, string> }>(
  params: Params,
  onBatch: (json: T) => boolean | void,
  opts: { maxRequests?: number; signal?: AbortSignal } = {},
): Promise<boolean> {
  const max = opts.maxRequests ?? 50;
  let cont: Record<string, string> | undefined = {};
  for (let n = 0; cont && n < max; n++) {
    const json: T = await api<T>({ action: 'query', ...params, ...cont }, opts.signal);
    if (onBatch(json) === false) return false;
    cont = json.continue;
  }
  return !cont;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** "foo_bar" → "Foo bar", first letter upper-cased like MediaWiki. */
export function normalizeTitle(title: string): string {
  const t = title.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function wikiUrl(title: string): string {
  return `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
}

// ---------- Common queries ----------

export interface ParsedPage {
  title: string;
  revId: number;
  html: string;
  categories: string[];
}

/** Rendered article HTML. `oldid` fetches a specific revision (replay); `urgent` skips the background queue. */
export async function parsePage(
  title: string,
  opts: { oldid?: number; signal?: AbortSignal; urgent?: boolean } = {},
): Promise<ParsedPage> {
  const json = await api<{
    parse: {
      title: string;
      revid: number;
      text: string;
      categories: { category: string; hidden?: boolean }[];
    };
  }>(
    {
      action: 'parse',
      ...(opts.oldid ? { oldid: opts.oldid } : { page: title, redirects: true }),
      prop: 'text|revid|categories',
      disableeditsection: true,
      disablelimitreport: true,
      disabletoc: true,
    },
    opts.signal,
    opts.urgent,
  );
  const p = json.parse;
  return {
    title: p.title,
    revId: p.revid,
    html: p.text,
    categories: p.categories.filter((c) => !c.hidden).map((c) => normalizeTitle(c.category)),
  };
}

/** Maps each input title to its canonical title (redirects + normalization); missing pages map to null. */
export async function resolveTitles(
  titles: string[],
  signal?: AbortSignal,
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  for (const batch of chunk([...new Set(titles)], 50)) {
    const json = await api<QueryResponse>(
      { action: 'query', titles: batch.join('|'), redirects: true },
      signal,
    );
    const q = json.query ?? {};
    const norm = new Map((q.normalized ?? []).map((n) => [n.from, n.to]));
    const redir = new Map((q.redirects ?? []).map((r) => [r.from, r.to]));
    const missing = new Set((q.pages ?? []).filter((p) => p.missing || p.invalid).map((p) => p.title));
    for (const t of batch) {
      let c = norm.get(t) ?? t;
      c = redir.get(c) ?? c;
      out.set(t, missing.has(c) ? null : c);
    }
  }
  return out;
}

export interface Summary {
  title: string;
  extract: string;
  description: string | null;
  thumbnail: string | null;
}

interface SummaryPage extends QueryPage {
  extract?: string;
  description?: string;
  thumbnail?: { source: string };
}

/** Lead extracts (plain text), short description and thumbnail; keyed by canonical and requested title. */
export async function getSummaries(titles: string[], signal?: AbortSignal, thumbSize = 240): Promise<Map<string, Summary>> {
  const out = new Map<string, Summary>();
  for (const batch of chunk([...new Set(titles)], 20)) {
    const json = await api<QueryResponse<SummaryPage>>(
      {
        action: 'query',
        titles: batch.join('|'),
        redirects: true,
        prop: 'extracts|pageimages|description',
        exintro: true,
        explaintext: true,
        exsentences: 3,
        exlimit: 20,
        piprop: 'thumbnail',
        pithumbsize: thumbSize,
      },
      signal,
    );
    const q = json.query ?? {};
    const original = new Map<string, string>();
    for (const n of q.normalized ?? []) original.set(n.to, n.from);
    for (const r of q.redirects ?? []) original.set(r.to, original.get(r.from) ?? r.from);
    for (const p of q.pages ?? []) {
      if (p.missing) continue;
      const s: Summary = {
        title: p.title,
        extract: p.extract ?? '',
        description: p.description ?? null,
        thumbnail: p.thumbnail?.source ?? null,
      };
      out.set(p.title, s);
      const from = original.get(p.title);
      if (from) out.set(from, s);
    }
  }
  return out;
}

/** Title autocomplete (articles only). */
export async function searchTitles(
  query: string,
  signal?: AbortSignal,
): Promise<{ title: string; description: string | null }[]> {
  if (!query.trim()) return [];
  const json = await api<QueryResponse<SummaryPage & { index?: number }>>(
    {
      action: 'query',
      generator: 'prefixsearch',
      gpssearch: query,
      gpsnamespace: 0,
      gpslimit: 8,
      prop: 'description',
      redirects: true,
    },
    signal,
  );
  return (json.query?.pages ?? [])
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((p) => ({ title: p.title, description: p.description ?? null }));
}
