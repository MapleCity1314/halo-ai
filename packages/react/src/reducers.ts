import type { HaloEvent, ToolCall } from "@halo-sdk/core";

// Pure reducers over the HaloEvent stream. Framework-free and unit-testable;
// the React hooks in `hooks.ts` are thin wrappers around these.

export interface CacheStatsState {
  hitTokens: number;
  missTokens: number;
  writeTokens: number;
  hitRate: number;
}

export const initialCacheStats = (): CacheStatsState => ({
  hitTokens: 0,
  missTokens: 0,
  writeTokens: 0,
  hitRate: 0,
});

export function cacheStatsReducer(state: CacheStatsState, event: HaloEvent): CacheStatsState {
  if (event.type !== "cache:hit") return state;
  const hitTokens = state.hitTokens + event.hitTokens;
  const missTokens = state.missTokens + event.missTokens;
  const total = hitTokens + missTokens;
  return {
    hitTokens,
    missTokens,
    writeTokens: state.writeTokens,
    hitRate: total > 0 ? hitTokens / total : 0,
  };
}

export interface CostState {
  turns: number;
  promptTokens: number;
  completionTokens: number;
  estimatedUsd: number;
}

export const initialCost = (): CostState => ({
  turns: 0,
  promptTokens: 0,
  completionTokens: 0,
  estimatedUsd: 0,
});

export function costReducer(state: CostState, event: HaloEvent): CostState {
  switch (event.type) {
    case "turn:end":
      return { ...state, turns: state.turns + 1 };
    case "cost":
      return {
        ...state,
        promptTokens: state.promptTokens + event.promptTokens,
        completionTokens: state.completionTokens + event.completionTokens,
        estimatedUsd: state.estimatedUsd + (event.estimatedUsd ?? 0),
      };
    default:
      return state;
  }
}

export interface LoopState {
  step: number;
  status: "idle" | "running" | "paused" | "error";
  lastError: string | null;
}

export const initialLoopState = (): LoopState => ({ step: 0, status: "idle", lastError: null });

export function loopStateReducer(state: LoopState, event: HaloEvent): LoopState {
  switch (event.type) {
    case "loop:step":
      return { ...state, step: event.step, status: "running" };
    case "loop:paused":
      return { ...state, status: "paused" };
    case "loop:resumed":
      return { ...state, status: "running" };
    case "loop:error":
      return { ...state, status: "error", lastError: event.error };
    case "turn:end":
      return state.status === "error" ? state : { ...state, status: "idle" };
    default:
      return state;
  }
}

export interface PendingApproval {
  toolCallId: string;
  call: ToolCall;
}

export const initialApprovals = (): PendingApproval[] => [];

export function approvalsReducer(state: PendingApproval[], event: HaloEvent): PendingApproval[] {
  switch (event.type) {
    case "hitl:pending":
      return [...state, { toolCallId: event.call.id, call: event.call }];
    case "hitl:resolved":
      return state.filter((a) => a.toolCallId !== event.toolCallId);
    default:
      return state;
  }
}
