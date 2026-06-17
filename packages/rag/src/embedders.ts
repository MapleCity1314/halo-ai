import type { Embedder } from "./index.js";

/**
 * Dependency-free, deterministic embedder using the hashing trick (signed
 * feature hashing). It maps each word token to a bucket and accumulates a
 * signed count, then L2-normalizes. No model, no network — good for demos,
 * tests, and small corpora where lexical overlap is enough. For semantic
 * retrieval, swap in {@link OpenAICompatibleEmbedder} or your own `Embedder`.
 */
export class HashEmbedder implements Embedder {
  private readonly _dim: number;

  constructor(opts?: { dimensions?: number }) {
    this._dim = Math.max(8, opts?.dimensions ?? 256);
  }

  embed(texts: string[]): Promise<number[][]> {
    return Promise.resolve(texts.map((t) => this._embedOne(t)));
  }

  private _embedOne(text: string): number[] {
    const vec = Array.from({ length: this._dim }, () => 0);
    const tokens = text.toLowerCase().match(/\w+/g) ?? [];
    for (const tok of tokens) {
      const h = fnv1a(tok);
      const idx = h % this._dim;
      const sign = (h & 1) === 0 ? 1 : -1;
      vec[idx] = (vec[idx] ?? 0) + sign;
    }
    let norm = 0;
    for (const v of vec) norm += v * v;
    norm = Math.sqrt(norm) || 1;
    return vec.map((v) => v / norm);
  }
}

/** FNV-1a 32-bit hash → non-negative integer. */
function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface OpenAICompatibleEmbedderOptions {
  apiKey: string;
  /** Embedding model id, e.g. `text-embedding-3-small`. */
  model: string;
  /** API base. Default OpenAI; point at any OpenAI-compatible `/embeddings`. */
  baseUrl?: string;
}

interface EmbeddingResponse {
  data?: { embedding: number[] }[];
}

/**
 * Calls an OpenAI-compatible `/embeddings` endpoint (OpenAI, or DeepSeek/others
 * that expose the same shape). Real semantic vectors, at the cost of a network
 * round-trip and an API key. Implements the same {@link Embedder} seam, so it
 * drops into `VectorRetriever` unchanged.
 */
export class OpenAICompatibleEmbedder implements Embedder {
  private readonly _apiKey: string;
  private readonly _model: string;
  private readonly _baseUrl: string;

  constructor(opts: OpenAICompatibleEmbedderOptions) {
    this._apiKey = opts.apiKey;
    this._model = opts.model;
    this._baseUrl = (opts.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const resp = await fetch(`${this._baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this._apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: this._model, input: texts }),
    });
    if (!resp.ok) {
      throw new Error(`Embeddings ${resp.status}: ${await resp.text().catch(() => "")}`);
    }
    const json = (await resp.json()) as EmbeddingResponse;
    return (json.data ?? []).map((d) => d.embedding);
  }
}
