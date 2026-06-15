import { describe, it, expect } from "vitest";
import {
  approvalsReducer,
  cacheStatsReducer,
  costReducer,
  initialApprovals,
  initialCacheStats,
  initialCost,
  initialLoopState,
  loopStateReducer,
} from "../src/reducers.js";
import type { HaloEvent, ToolCall } from "@halo-sdk/core";

const call: ToolCall = { id: "t1", type: "function", function: { name: "f", arguments: "{}" } };

function fold<S>(reducer: (s: S, e: HaloEvent) => S, init: S, events: HaloEvent[]): S {
  return events.reduce(reducer, init);
}

describe("cacheStatsReducer", () => {
  it("accumulates hit/miss and derives hit rate", () => {
    const state = fold(cacheStatsReducer, initialCacheStats(), [
      { type: "cache:hit", ts: 0, hitTokens: 80, missTokens: 20, hitRate: 0.8 },
      { type: "cache:hit", ts: 0, hitTokens: 20, missTokens: 80, hitRate: 0.2 },
    ]);
    expect(state.hitTokens).toBe(100);
    expect(state.missTokens).toBe(100);
    expect(state.hitRate).toBeCloseTo(0.5);
  });

  it("ignores unrelated events", () => {
    const state = cacheStatsReducer(initialCacheStats(), { type: "turn:start", ts: 0, turn: 1 });
    expect(state).toEqual(initialCacheStats());
  });
});

describe("costReducer", () => {
  it("counts turns and sums tokens + usd", () => {
    const state = fold(costReducer, initialCost(), [
      { type: "turn:end", ts: 0, turn: 1, usage: { promptTokens: 0, completionTokens: 0 } },
      { type: "cost", ts: 0, promptTokens: 100, completionTokens: 10, estimatedUsd: 0.02 },
      { type: "cost", ts: 0, promptTokens: 50, completionTokens: 5, estimatedUsd: null },
    ]);
    expect(state.turns).toBe(1);
    expect(state.promptTokens).toBe(150);
    expect(state.estimatedUsd).toBeCloseTo(0.02);
  });
});

describe("loopStateReducer", () => {
  it("tracks step + status transitions", () => {
    let s = loopStateReducer(initialLoopState(), { type: "loop:step", ts: 0, step: 1 });
    expect(s).toMatchObject({ step: 1, status: "running" });
    s = loopStateReducer(s, { type: "loop:paused", ts: 0, reason: "hitl" });
    expect(s.status).toBe("paused");
    s = loopStateReducer(s, { type: "loop:resumed", ts: 0 });
    expect(s.status).toBe("running");
    s = loopStateReducer(s, { type: "loop:error", ts: 0, step: 1, error: "boom", policy: "skip" });
    expect(s).toMatchObject({ status: "error", lastError: "boom" });
  });

  it("returns to idle on turn:end unless errored", () => {
    const running = loopStateReducer(initialLoopState(), { type: "loop:step", ts: 0, step: 2 });
    const ended = loopStateReducer(running, {
      type: "turn:end",
      ts: 0,
      turn: 1,
      usage: { promptTokens: 0, completionTokens: 0 },
    });
    expect(ended.status).toBe("idle");
  });
});

describe("approvalsReducer", () => {
  it("adds on pending and removes on resolved", () => {
    let s = approvalsReducer(initialApprovals(), { type: "hitl:pending", ts: 0, call });
    expect(s).toHaveLength(1);
    expect(s[0]!.toolCallId).toBe("t1");
    s = approvalsReducer(s, {
      type: "hitl:resolved",
      ts: 0,
      toolCallId: "t1",
      decision: "approve",
    });
    expect(s).toHaveLength(0);
  });
});
