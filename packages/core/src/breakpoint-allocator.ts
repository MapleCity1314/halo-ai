import type { CacheAnchor, CacheAnchorEntry, CachingProfile } from "./model-adapter.js";

/**
 * Relative importance of each anchor kind when the breakpoint budget is tight.
 * Higher wins. System/tools are the most reused (stable across every turn);
 * conversation milestones are the most volatile.
 */
const KIND_PRIORITY: Record<CacheAnchor["kind"], number> = {
  tools: 5,
  system: 4,
  fewshots: 3,
  rag: 2,
  memory: 1,
  milestone: 0,
};

/**
 * Decide which message indices receive an explicit cache breakpoint.
 *
 * Explicit providers (Anthropic) cap breakpoints (default 4) and cache
 * cumulatively up to each one — a breakpoint also reuses every earlier cached
 * prefix. So a sub-threshold block (e.g. a small RAG segment) does not need its
 * own breakpoint: a breakpoint placed downstream covers it automatically. This
 * function therefore:
 *
 *   1. drops anchors whose cumulative prefix is below `minTokensPerBreakpoint`
 *      (not worth their own breakpoint — coalesced under a later one),
 *   2. if the remaining anchors fit the budget, keeps them all,
 *   3. otherwise ranks by kind priority then by token mass (later index caches
 *      more cumulative content) and keeps the top `maxBreakpoints`.
 *
 * Implicit / none providers return an empty set — they cache by prefix match and
 * ignore breakpoints on the wire.
 *
 * @param tokenCountUpTo cumulative prompt tokens for messages `[0..messageIndex]` inclusive.
 */
export function allocateBreakpoints(
  anchors: CacheAnchorEntry[],
  profile: CachingProfile,
  tokenCountUpTo: (messageIndex: number) => number,
): Set<number> {
  const result = new Set<number>();
  if (profile.mode !== "explicit") return result;

  const max = profile.maxBreakpoints ?? 4;
  if (max <= 0) return result;
  const minTokens = profile.minTokensPerBreakpoint ?? 0;

  const eligible = anchors
    .filter((e) => tokenCountUpTo(e.messageIndex) >= minTokens)
    .sort((a, b) => a.messageIndex - b.messageIndex);

  if (eligible.length <= max) {
    for (const e of eligible) result.add(e.messageIndex);
    return result;
  }

  // Over budget: rank by kind priority, breaking ties toward the later index
  // (a later breakpoint caches more cumulative content).
  const ranked = [...eligible].sort((a, b) => {
    const byKind = KIND_PRIORITY[b.anchor.kind] - KIND_PRIORITY[a.anchor.kind];
    if (byKind !== 0) return byKind;
    return b.messageIndex - a.messageIndex;
  });

  for (const e of ranked.slice(0, max)) result.add(e.messageIndex);
  return result;
}
