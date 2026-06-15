import type { ChatMessage } from "./types.js";
import type { CacheAnchor, CacheAnchorEntry } from "./model-adapter.js";
import type { CacheSegment } from "./cache-segment.js";

export interface InvalidatedSegment {
  id: string;
  kind: CacheAnchor["kind"];
}

export interface AssembleResult {
  prefix: ChatMessage[];
  history: ChatMessage[];
  cacheAnchors: CacheAnchorEntry[];
  /** Segments whose fingerprint changed since the previous assemble, in order. */
  invalidated: InvalidatedSegment[];
}

export interface AssembleInput {
  /** The stable prefix segment (system + tools + few-shots). */
  prefixSegment: CacheSegment;
  /** Anchored-history segments (RAG, memory, milestones) in most-stable-first order. */
  contextSegments?: CacheSegment[];
  /** The volatile message tail (already passed through the ContextStrategy). */
  history: ChatMessage[];
}

/**
 * Flattens cache segments + the volatile history into one `{ prefix, history }`
 * stream and computes the cache anchors that sit at each segment boundary.
 *
 * The moat invariant: every cacheable segment must precede the volatile tail,
 * ordered most-stable-first. A changed segment invalidates only the cache for
 * segments after it — so an unstable segment placed early silently destroys
 * downstream cache hits. The assembler enforces structural ordering (all
 * segments before the tail) and reports which segments changed via
 * `invalidated`, so callers can surface accurate `cache:miss` attribution
 * instead of a mystery miss.
 */
export class PromptAssembler {
  private _lastFingerprints = new Map<string, string>();

  assemble(input: AssembleInput): AssembleResult {
    const prefix = input.prefixSegment.toMessages();
    const contextSegments = input.contextSegments ?? [];

    const anchoredHistory: ChatMessage[] = [];
    const cacheAnchors: CacheAnchorEntry[] = [];
    const invalidated: InvalidatedSegment[] = [];

    // Prefix anchor sits at the last prefix message.
    if (prefix.length > 0) {
      cacheAnchors.push({ messageIndex: prefix.length - 1, anchor: anchorOf(input.prefixSegment) });
    }
    this._track(input.prefixSegment, invalidated);

    // Anchored-history segments: placed before the volatile tail, each anchored
    // at its last message within the concatenated [...prefix, ...anchoredHistory].
    for (const seg of contextSegments) {
      const msgs = seg.toMessages();
      if (msgs.length > 0) {
        for (const m of msgs) anchoredHistory.push(m);
        cacheAnchors.push({
          messageIndex: prefix.length + anchoredHistory.length - 1,
          anchor: anchorOf(seg),
        });
      }
      this._track(seg, invalidated);
    }

    return {
      prefix,
      history: [...anchoredHistory, ...input.history],
      cacheAnchors,
      invalidated,
    };
  }

  private _track(seg: CacheSegment, invalidated: InvalidatedSegment[]): void {
    const prev = this._lastFingerprints.get(seg.id);
    if (prev !== undefined && prev !== seg.fingerprint) {
      invalidated.push({ id: seg.id, kind: seg.kind });
    }
    this._lastFingerprints.set(seg.id, seg.fingerprint);
  }
}

function anchorOf(seg: CacheSegment): CacheAnchor {
  return { id: seg.id, kind: seg.kind, ttl: seg.ttl, fingerprint: seg.fingerprint };
}
