import { useEffect, useRef, useState } from "react";
import type { HaloEvent, Observer } from "@halo-sdk/core";
import {
  approvalsReducer,
  cacheStatsReducer,
  costReducer,
  initialApprovals,
  initialCacheStats,
  initialCost,
  initialLoopState,
  loopStateReducer,
  type CacheStatsState,
  type CostState,
  type LoopState,
  type PendingApproval,
} from "./reducers.js";

/**
 * A subscribe function — exactly the shape of `HaloAgent.observe`. Pass
 * `agent.observe` directly, or a transport that fans `HaloEvent`s to the client.
 */
export type Subscribe = (observer: Observer) => () => void;

/**
 * Generic hook: fold the {@link HaloEvent} stream into derived state via a pure
 * reducer. The building block for all the specific hooks below.
 */
export function useHaloState<S>(
  subscribe: Subscribe,
  reducer: (state: S, event: HaloEvent) => S,
  initial: () => S,
): S {
  const [state, setState] = useState<S>(initial);
  const reducerRef = useRef(reducer);
  reducerRef.current = reducer;

  useEffect(() => {
    return subscribe((event) => setState((prev) => reducerRef.current(prev, event)));
  }, [subscribe]);

  return state;
}

/** Live prefix-cache hit/miss/write tokens + hit rate. */
export function useCacheStats(subscribe: Subscribe): CacheStatsState {
  return useHaloState(subscribe, cacheStatsReducer, initialCacheStats);
}

/** Cumulative turns, tokens, and estimated USD spend. */
export function useCost(subscribe: Subscribe): CostState {
  return useHaloState(subscribe, costReducer, initialCost);
}

/** Current agent-loop step + status (idle/running/paused/error). */
export function useLoopState(subscribe: Subscribe): LoopState {
  return useHaloState(subscribe, loopStateReducer, initialLoopState);
}

/** Pending human-in-the-loop tool approvals (for an approval UI). */
export function useApprovals(subscribe: Subscribe): PendingApproval[] {
  return useHaloState(subscribe, approvalsReducer, initialApprovals);
}

/** A cacheability grade derived live from the hit rate (A–F). */
export function useCacheProfile(subscribe: Subscribe): CacheStatsState & {
  grade: "A" | "B" | "C" | "D" | "F";
} {
  const stats = useCacheStats(subscribe);
  return { ...stats, grade: gradeFor(stats.hitRate) };
}

function gradeFor(hitRate: number): "A" | "B" | "C" | "D" | "F" {
  if (hitRate >= 0.9) return "A";
  if (hitRate >= 0.75) return "B";
  if (hitRate >= 0.5) return "C";
  if (hitRate >= 0.25) return "D";
  return "F";
}
