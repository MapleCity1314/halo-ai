import { StableContext, type CacheSegment, type ChatMessage } from "@halo-sdk/core";

/** A single remembered fact with an id and optional metadata. */
export interface MemoryEntry {
  id: string;
  text: string;
  metadata?: Record<string, unknown>;
}

export interface MemoryStoreOptions {
  /** Segment id (for cache miss attribution). Default "memory". */
  segmentId?: string;
  /** Initial entries. */
  entries?: MemoryEntry[];
  /** Format an entry into a context message line. Default: `- text`. */
  format?: (entry: MemoryEntry) => string;
  /** Role used for the synthesized memory message. Default "user". */
  role?: "system" | "user" | "assistant";
}

/**
 * Cache-aware long-term memory.
 *
 * Memory lives in a single {@link CacheSegment} placed before the volatile
 * history tail, so it sits *inside* the prefix cache. It stays byte-stable —
 * and the cache stays warm — until an explicit write. {@link remember} is
 * append-only (keeps the existing cached prefix valid); {@link forget} /
 * {@link clear} rebuild the block (a deliberate, attributable cache miss).
 *
 * Each entry is its own message so that appends extend the block without
 * touching earlier entries — the prefix up to the previous tail stays cached.
 */
export class MemoryStore {
  readonly segment: StableContext;

  private readonly _format: (entry: MemoryEntry) => string;
  private readonly _role: "system" | "user" | "assistant";
  private _entries: MemoryEntry[] = [];

  constructor(opts?: MemoryStoreOptions) {
    this._format = opts?.format ?? ((e) => `- ${e.text}`);
    this._role = opts?.role ?? "user";
    this.segment = new StableContext({
      id: opts?.segmentId ?? "memory",
      kind: "memory",
      messages: [],
    });
    if (opts?.entries?.length) {
      this._entries = [...opts.entries];
      this._rebuild();
    }
  }

  /** All current entries, in insertion order. */
  get entries(): readonly MemoryEntry[] {
    return this._entries;
  }

  /**
   * Append a fact. Append-only growth keeps the already-cached prefix valid —
   * only the new tail of the memory block is uncached on the next turn.
   */
  remember(text: string, opts?: { id?: string; metadata?: Record<string, unknown> }): MemoryEntry {
    const entry: MemoryEntry = {
      id: opts?.id ?? `mem_${this._entries.length + 1}`,
      text,
      metadata: opts?.metadata,
    };
    this._entries.push(entry);
    this.segment.append([this._toMessage(entry)]);
    return entry;
  }

  /** Remove an entry by id. Rebuilds the block (attributable cache miss). Returns true if removed. */
  forget(id: string): boolean {
    const next = this._entries.filter((e) => e.id !== id);
    if (next.length === this._entries.length) return false;
    this._entries = next;
    this._rebuild();
    return true;
  }

  /** Remove all entries. Rebuilds the (now empty) block. */
  clear(): void {
    this._entries = [];
    this.segment.setMessages([]);
  }

  /** Recall all remembered facts as plain strings. */
  recall(): string[] {
    return this._entries.map((e) => e.text);
  }

  private _rebuild(): void {
    this.segment.setMessages(this._entries.map((e) => this._toMessage(e)));
  }

  private _toMessage(entry: MemoryEntry): ChatMessage {
    return { role: this._role, content: this._format(entry), discardable: false };
  }
}

export type { CacheSegment };
