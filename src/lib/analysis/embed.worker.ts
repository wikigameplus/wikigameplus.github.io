// Module worker hosting the feature-extraction pipeline (see embed.ts for the protocol).
import { env, pipeline, type FeatureExtractionPipeline, type ProgressInfo } from '@huggingface/transformers';
import type { WorkerRequest, WorkerResponse } from './embed';

const MODEL = 'Xenova/all-MiniLM-L6-v2';

// Models come from the Hugging Face hub only (the dev server would answer /models/* with index.html).
env.allowLocalModels = false;

interface WorkerScope {
  postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
  addEventListener(type: 'message', fn: (e: MessageEvent<WorkerRequest>) => void): void;
}
// The project compiles with the DOM lib, which types `self` as Window.
const scope = self as unknown as WorkerScope;

let extractor: Promise<FeatureExtractionPipeline> | null = null;

function onProgress(info: ProgressInfo): void {
  if (info.status === 'progress_total') scope.postMessage({ type: 'progress', frac: info.progress / 100 });
}

function getExtractor(): Promise<FeatureExtractionPipeline> {
  if (!extractor) {
    const p = pipeline('feature-extraction', MODEL, { dtype: 'q8', progress_callback: onProgress });
    extractor = p;
    // A failed load (offline, blocked CDN) is retried on the next request.
    p.catch(() => {
      if (extractor === p) extractor = null;
    });
  }
  return extractor;
}

async function handle(msg: WorkerRequest): Promise<void> {
  try {
    const fe = await getExtractor();
    if (msg.type === 'load') {
      scope.postMessage({ id: msg.id, type: 'loaded' });
      return;
    }
    const out = await fe(msg.texts, { pooling: 'mean', normalize: true });
    const dim = out.dims[out.dims.length - 1];
    // Transfer an owned buffer: copy only when the tensor is not a whole Float32Array buffer.
    const raw = out.data;
    const data =
      raw instanceof Float32Array && raw.byteOffset === 0 && raw.byteLength === raw.buffer.byteLength
        ? raw
        : Float32Array.from(raw, Number);
    scope.postMessage({ id: msg.id, type: 'embedded', data, dim }, [data.buffer]);
  } catch (err) {
    scope.postMessage({ id: msg.id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
}

scope.addEventListener('message', (e) => void handle(e.data));
