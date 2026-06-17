import { StableContext, type CacheSegment, type ChatMessage } from "@halo-sdk/core";

/** A retrievable document. */
export interface RagDocument {
  id: string;
  text: string;
  metadata?: Record<string, unknown>;
}

/** A document with a relevance score (higher = more relevant). */
export interface ScoredDocument extends RagDocument {
  score: number;
}

// ── Seams (bring your own implementation) ──

/** Turns text into vectors. Seam — wrap any embedding model. */
export interface Embedder {
  embed(texts: string[]): Promise<number[][]>;
}

/** Stores + searches document vectors. Seam — wrap any vector DB. */
export interface VectorStore {
  add(docs: RagDocument[], embeddings: number[][]): Promise<void> | void;
  query(embedding: number[], k: number): Promise<ScoredDocument[]> | ScoredDocument[];
}

/** Produces relevant documents for a query. Seam — the top-level RAG interface. */
export interface Retriever {
  retrieve(query: string, k: number): Promise<RagDocument[]>;
}

// ── In-memory defaults (dependency-free) ──

/** Cosine similarity of two equal-length vectors. */
export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

/** A simple in-memory cosine vector store. Good for tests, demos, small corpora. */
export class MemoryVectorStore implements VectorStore {
  private _items: { doc: RagDocument; embedding: number[] }[] = [];

  add(docs: RagDocument[], embeddings: number[][]): void {
    for (let i = 0; i < docs.length; i++) {
      this._items.push({ doc: docs[i]!, embedding: embeddings[i]! });
    }
  }

  query(embedding: number[], k: number): ScoredDocument[] {
    return this._items
      .map(({ doc, embedding: e }) => ({ ...doc, score: cosineSimilarity(embedding, e) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }
}

/** Build a {@link Retriever} from an {@link Embedder} + {@link VectorStore}. */
export class VectorRetriever implements Retriever {
  constructor(
    private readonly _embedder: Embedder,
    private readonly _store: VectorStore,
  ) {}

  async retrieve(query: string, k: number): Promise<RagDocument[]> {
    const [queryEmbedding] = await this._embedder.embed([query]);
    return [...(await this._store.query(queryEmbedding!, k))];
  }
}

// ── Cache-aware orchestration (what Halo owns) ──

export interface CacheAwareRagOptions {
  retriever: Retriever;
  /** Docs to retrieve per query. Default 4. */
  k?: number;
  /**
   * Sticky-retrieval threshold. If the new query's lexical similarity to the
   * last one is ≥ this, retrieval is skipped and the cached segment is reused.
   * Default 0.85. Set to 1 to always re-retrieve.
   */
  stickyThreshold?: number;
  /** Segment id (for cache miss attribution). Default "rag". */
  segmentId?: string;
  /** Format a document into a context message. Default: `[doc id] text`. */
  formatDoc?: (doc: RagDocument) => string;
  /** Override the lexical similarity measure (default token Jaccard). */
  similarity?: (a: string, b: string) => number;
}

/**
 * Cache-aware RAG: turns a {@link Retriever} into a reusable {@link CacheSegment}
 * with two cache-preserving policies:
 *
 * - **sticky retrieval** — when consecutive queries are near-duplicates, skip
 *   re-retrieval entirely so the segment (and the prefix cache after it) is
 *   untouched, and
 * - **append-only growth** — when a new result set extends the previous one,
 *   append the new docs instead of rebuilding, keeping the already-cached prefix
 *   valid; only a genuinely different result set rebuilds (and busts) the block.
 *
 * Attach `rag.segment` via `agent.setContextSegments([rag.segment])`.
 */
export class CacheAwareRag {
  readonly segment: StableContext;

  private readonly _retriever: Retriever;
  private readonly _k: number;
  private readonly _stickyThreshold: number;
  private readonly _formatDoc: (doc: RagDocument) => string;
  private readonly _similarity: (a: string, b: string) => number;

  private _lastQuery: string | null = null;
  private _docIds: string[] = [];

  constructor(opts: CacheAwareRagOptions) {
    this._retriever = opts.retriever;
    this._k = opts.k ?? 4;
    this._stickyThreshold = opts.stickyThreshold ?? 0.85;
    this._formatDoc = opts.formatDoc ?? ((d) => `[${d.id}] ${d.text}`);
    this._similarity = opts.similarity ?? jaccardSimilarity;
    this.segment = new StableContext({ id: opts.segmentId ?? "rag", kind: "rag", messages: [] });
  }

  /** Document ids currently in the segment, in order. */
  get documentIds(): readonly string[] {
    return this._docIds;
  }

  /**
   * Refresh the segment for `query`. Returns whether a retrieval actually ran
   * (`false` = sticky reuse) and whether the cache was preserved (append-only or
   * skip) vs. busted (rebuild).
   */
  async update(query: string): Promise<{ retrieved: boolean; cachePreserved: boolean }> {
    if (
      this._lastQuery !== null &&
      this._docIds.length > 0 &&
      this._similarity(query, this._lastQuery) >= this._stickyThreshold
    ) {
      return { retrieved: false, cachePreserved: true }; // sticky — segment untouched
    }

    this._lastQuery = query;
    const docs = await this._retriever.retrieve(query, this._k);
    const newIds = docs.map((d) => d.id);

    // Append-only when the previous ids are an ordered prefix of the new ids.
    const isPrefix =
      this._docIds.length > 0 &&
      this._docIds.length <= newIds.length &&
      this._docIds.every((id, i) => id === newIds[i]);

    if (isPrefix) {
      const extra = docs.slice(this._docIds.length);
      this.segment.append(extra.map((d) => this._toMessage(d)));
      this._docIds = newIds;
      return { retrieved: true, cachePreserved: true };
    }

    this.segment.setMessages(docs.map((d) => this._toMessage(d)));
    this._docIds = newIds;
    return { retrieved: true, cachePreserved: this._docIds.length === 0 };
  }

  private _toMessage(doc: RagDocument): ChatMessage {
    return { role: "user", content: this._formatDoc(doc), discardable: false };
  }
}

/** Token-set Jaccard similarity (lowercased word tokens). */
export function jaccardSimilarity(a: string, b: string): number {
  const ta = new Set(a.toLowerCase().match(/\w+/g) ?? []);
  const tb = new Set(b.toLowerCase().match(/\w+/g) ?? []);
  if (ta.size === 0 && tb.size === 0) return 1;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const union = ta.size + tb.size - inter;
  return union === 0 ? 0 : inter / union;
}

export { HashEmbedder, OpenAICompatibleEmbedder } from "./embedders.js";
export type { OpenAICompatibleEmbedderOptions } from "./embedders.js";

export type { CacheSegment };
