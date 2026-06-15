import { createHash } from "node:crypto";
import type { ChatMessage } from "./types.js";
import type { CacheAnchor } from "./model-adapter.js";

export type SegmentKind = CacheAnchor["kind"];
export type SegmentPosition = "prefix" | "anchored-history";

/**
 * A cacheable, fingerprinted block of messages. Generalizes {@link StablePrefix}.
 *
 * Segments are the unit of cache-aware assembly: a `prefix` segment is the
 * stable system/tools/few-shots block; `anchored-history` segments (RAG blocks,
 * long-term memory, conversation milestones) sit before the volatile message
 * tail so their tokens stay inside the cached prefix.
 */
export interface CacheSegment {
  readonly id: string;
  readonly kind: SegmentKind;
  readonly position: SegmentPosition;
  readonly ttl?: "short" | "long";
  /** Materialize to wire messages, in order. */
  toMessages(): ChatMessage[];
  /** Stable fingerprint; changes when content changes → miss attribution fires. */
  readonly fingerprint: string;
}

export interface StableContextOptions {
  id: string;
  /** Typically "rag" | "memory" | "milestone". */
  kind: SegmentKind;
  messages: ChatMessage[];
  ttl?: "short" | "long";
  hashFn?: (input: string) => string;
}

/**
 * A fingerprinted block of messages anchored inside dynamic history.
 *
 * RAG context, long-term memory, and conversation milestones become cacheable
 * by wrapping them in a `StableContext` placed before the volatile tail. Mutating
 * the block bumps its fingerprint, which invalidates only the cache for segments
 * after it — use {@link append} for append-only growth that keeps the existing
 * cached prefix intact.
 */
export class StableContext implements CacheSegment {
  readonly id: string;
  readonly kind: SegmentKind;
  readonly position = "anchored-history" as const;
  readonly ttl?: "short" | "long";
  private _messages: ChatMessage[];
  private readonly _hashFn: (input: string) => string;
  private _fingerprintCache: string | null = null;

  constructor(opts: StableContextOptions) {
    this.id = opts.id;
    this.kind = opts.kind;
    this.ttl = opts.ttl;
    this._messages = opts.messages.map((m) => ({ ...m }));
    this._hashFn = opts.hashFn ?? defaultHash;
  }

  toMessages(): ChatMessage[] {
    return this._messages.map((m) => ({ ...m }));
  }

  get fingerprint(): string {
    if (this._fingerprintCache !== null) return this._fingerprintCache;
    this._fingerprintCache = this._hashFn(JSON.stringify(this._messages));
    return this._fingerprintCache;
  }

  /** Replace the segment's messages (e.g. a fresh retrieval). Bumps the fingerprint. */
  setMessages(messages: ChatMessage[]): void {
    this._messages = messages.map((m) => ({ ...m }));
    this._fingerprintCache = null;
  }

  /** Append messages. Append-only growth keeps the already-cached prefix valid. */
  append(messages: ChatMessage[]): void {
    for (const m of messages) this._messages.push({ ...m });
    this._fingerprintCache = null;
  }
}

function defaultHash(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 16);
}
