// Sentence embeddings (all-MiniLM-L6-v2, see embed.worker.ts) computed in a shared module Web Worker.
// Vectors are mean-pooled and L2-normalized, so cosine similarity is a dot product.

type RequestBody = { type: 'load' } | { type: 'embed'; texts: string[] };
export type WorkerRequest = RequestBody & { id: number };

export type WorkerResponse =
  | { type: 'progress'; frac: number }
  | { id: number; type: 'loaded' }
  | { id: number; type: 'embedded'; data: Float32Array; dim: number }
  | { id: number; type: 'error'; message: string };

type Reply = Extract<WorkerResponse, { type: 'loaded' | 'embedded' }>;

interface Pending {
  resolve: (r: Reply) => void;
  reject: (err: Error) => void;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
const progressListeners = new Set<(frac: number) => void>();
let loading: Promise<void> | null = null;

function failAll(err: Error): void {
  for (const p of pending.values()) p.reject(err);
  pending.clear();
}

function getWorker(): Worker {
  if (worker) return worker;
  if (typeof Worker === 'undefined') throw new Error('Web Workers are not available');
  const w = new Worker(new URL('./embed.worker.ts', import.meta.url), { type: 'module' });
  w.addEventListener('message', (e: MessageEvent<WorkerResponse>) => {
    const msg = e.data;
    if (msg.type === 'progress') {
      for (const fn of progressListeners) fn(msg.frac);
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.type === 'error') p.reject(new Error(msg.message));
    else p.resolve(msg);
  });
  w.addEventListener('error', (e: ErrorEvent) => {
    // The worker script itself failed (e.g. chunk failed to load offline): start fresh next time.
    w.terminate();
    if (worker === w) worker = null;
    loading = null;
    failAll(new Error(e.message || 'Embedding worker failed'));
  });
  worker = w;
  return w;
}

function send(body: RequestBody): Promise<Reply> {
  const w = getWorker();
  const id = nextId++;
  const { promise, resolve, reject } = Promise.withResolvers<Reply>();
  pending.set(id, { resolve, reject });
  const msg: WorkerRequest = { ...body, id };
  w.postMessage(msg);
  return promise;
}

function abortable<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  signal.throwIfAborted();
  const { promise, reject } = Promise.withResolvers<never>();
  const onAbort = () => reject(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  return Promise.race([p, promise]).finally(() => signal.removeEventListener('abort', onAbort));
}

/**
 * Loads the model (downloading it on first use; the browser caches it afterwards).
 * `onProgress` receives the download fraction 0..1. Rejects when the model is unavailable;
 * a later call retries.
 */
export function loadEmbedder(onProgress?: (frac: number) => void, signal?: AbortSignal): Promise<void> {
  if (onProgress) progressListeners.add(onProgress);
  if (!loading) {
    const p = send({ type: 'load' }).then(() => undefined);
    loading = p;
    p.catch(() => {
      if (loading === p) loading = null;
    });
  }
  const current = loading;
  return abortable(current, signal).finally(() => {
    if (onProgress) progressListeners.delete(onProgress);
  });
}

/** Embeds texts into normalized vectors (one per text, same order). */
export async function embedTexts(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
  if (texts.length === 0) return [];
  const reply = await abortable(send({ type: 'embed', texts }), signal);
  if (reply.type !== 'embedded') throw new Error('Unexpected embedding reply');
  const { data, dim } = reply;
  return texts.map((_, i) => data.subarray(i * dim, (i + 1) * dim));
}

/** Dot product; equals cosine similarity for normalized vectors. */
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < n; i++) dot += a[i] * b[i];
  return dot;
}
