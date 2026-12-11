// Per-page context for the analysis report: semantic similarity to the target, hub size,
// out-degree, popularity and topic, plus the zoom-out / home-in phase report.
// Every metric degrades to null independently (offline model, API failure); abort is honored.
import type { Analysis, Enrichment, Game, TopicInfo } from '../../types';
import { cached, DAY } from '../db';
import { api, getSummaries, type QueryPage } from '../wiki/api';
import { cosine, embedTexts, loadEmbedder } from './embed';
import { detectPhases } from './phases';
import { cachedBatch, fetchTopics, queryTitles } from './topics';

export interface EnrichProgress {
  stage: string;
  frac: number;
}

interface EnrichOptions {
  signal?: AbortSignal;
  onProgress?: (p: EnrichProgress) => void;
}

interface SearchResponse {
  query?: { searchinfo?: { totalhits: number } };
}

interface PageviewsPage extends QueryPage {
  pageviews?: Record<string, number | null>;
}

const LOAD_STAGE = 'Loading language model';
const EMBED_BATCH = 16;

/** Runs an optional enrichment step; failures other than abort yield `fallback`. */
async function soft<T>(step: string, fn: () => Promise<T>, fallback: T, signal?: AbortSignal): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (signal?.aborted) throw err;
    console.warn(`Enrichment: ${step} unavailable`, err);
    return fallback;
  }
}

/** Lead embeddings per title (cached); throws when summaries or the model are unavailable. */
function leadVectors(
  titles: string[],
  report: (stage: string, frac: number) => void,
  signal?: AbortSignal,
): Promise<Map<string, number[]>> {
  return cachedBatch<number[]>('emb:minilm:', titles, 30 * DAY, async (missing) => {
    // Download the model while the summaries are fetched; report it once it is what we wait on.
    let stage = 'Fetching summaries';
    let modelFrac = 0;
    const ready = loadEmbedder((f) => {
      modelFrac = f;
      if (stage === LOAD_STAGE) report(LOAD_STAGE, f);
    }, signal);
    ready.catch(() => {}); // observed below; avoids an unhandled rejection while summaries load
    report(stage, 0);
    const summaries = await getSummaries(missing, signal);
    report(stage, 1);
    stage = LOAD_STAGE;
    report(LOAD_STAGE, modelFrac);
    await ready;
    report(LOAD_STAGE, 1);

    const texts = missing.map((t) => {
      const s = summaries.get(t);
      return [s?.description, s?.extract].filter(Boolean).join('. ') || t;
    });
    const out = new Map<string, number[]>();
    for (let i = 0; i < missing.length; i += EMBED_BATCH) {
      report('Embedding', i / missing.length);
      const vecs = await embedTexts(texts.slice(i, i + EMBED_BATCH), signal);
      vecs.forEach((v, k) => out.set(missing[i + k], Array.from(v)));
    }
    report('Embedding', 1);
    return out;
  });
}

function inDegreeOf(title: string, signal?: AbortSignal): Promise<number | null> {
  return cached(`indeg:${title}`, 7 * DAY, async () => {
    const json = await api<SearchResponse>(
      {
        action: 'query',
        list: 'search',
        srsearch: `linksto:"${title.replace(/"/g, '\\"')}"`,
        srnamespace: 0,
        srlimit: 1,
        srinfo: 'totalhits',
        srprop: '',
      },
      signal,
    );
    return json.query?.searchinfo?.totalhits ?? null;
  });
}

/** Average daily views over the last 30 days (days without data count as 0). */
function averageViews(days: Record<string, number | null> | undefined): number | undefined {
  const values = Object.values(days ?? {});
  if (!values.some((v) => v !== null)) return undefined;
  return values.reduce<number>((sum, v) => sum + (v ?? 0), 0) / values.length;
}

export async function enrichAnalysis(game: Game, _analysis: Analysis, opts: EnrichOptions = {}): Promise<Enrichment> {
  const { signal, onProgress } = opts;
  const report = (stage: string, frac: number) => onProgress?.({ stage, frac });
  const path = game.path;
  const target = game.puzzle.target;
  const unique = [...new Set(path)];

  // Similarity of each lead to the target's lead.
  const vectors = await soft(
    'similarity',
    () => leadVectors([...new Set([...unique, target])], report, signal),
    new Map<string, number[]>(),
    signal,
  );
  const targetVec = vectors.get(target);
  const sim = path.map((t) => {
    const v = vectors.get(t);
    return targetVec && v ? cosine(v, targetVec) : null;
  });

  // Hub sizes (incoming links) and popularity.
  let done = 0;
  const total = unique.length + 1;
  report('Hub sizes', 0);
  const views = await soft(
    'pageviews',
    () =>
      cachedBatch<number | null>('pv30:', unique, DAY, (missing) =>
        queryTitles<PageviewsPage, number>(
          missing,
          { prop: 'pageviews', pvipdays: 30 },
          (p) => averageViews(p.pageviews),
          signal,
        ),
      ),
    new Map<string, number | null>(),
    signal,
  );
  report('Hub sizes', ++done / total);
  const degrees = new Map(
    await Promise.all(
      unique.map(async (t): Promise<[string, number | null]> => {
        const d = await soft('incoming links', () => inDegreeOf(t, signal), null, signal);
        report('Hub sizes', ++done / total);
        return [t, d];
      }),
    ),
  );

  // Topics.
  const topicList = await soft(
    'topics',
    () => fetchTopics(unique, { signal, onProgress: (f) => report('Topics', f) }),
    unique.map((title): TopicInfo => ({ title, qid: null, label: null, domain: 'Other' })),
    signal,
  );
  const topicOf = new Map(topicList.map((t) => [t.title, t]));

  const inDegree = path.map((t) => degrees.get(t) ?? null);
  const last = path[path.length - 1];
  return {
    sim,
    inDegree,
    outDegree: path.map((t) => {
      const page = game.pages[t];
      return page ? new Set(page.links.map((l) => l.title)).size : null;
    }),
    pageviews: path.map((t) => views.get(t) ?? null),
    topics: path.map((t) => topicOf.get(t) ?? { title: t, qid: null, label: null, domain: 'Other' }),
    phases: detectPhases(sim, inDegree, path.length, {
      titles: path,
      endsAtTarget: game.status === 'won' || last === target,
    }),
  };
}
