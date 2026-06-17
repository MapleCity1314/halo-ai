import { describe, it, expect } from "vitest";
import { LoopGuard } from "../src/loop-guard.js";
import { HaloAgentImpl } from "../src/session-impl.js";
import type { ToolCall, HaloEvent } from "../src/index.js";
import { MockAdapter, defaultUsage } from "./mock-adapter.js";

const mk = (name: string, args: string): ToolCall => ({
  id: "c",
  type: "function",
  function: { name, arguments: args },
});

describe("LoopGuard (detection)", () => {
  it("flags a storm once the same call recurs threshold times", () => {
    const g = new LoopGuard({ threshold: 3 });
    expect(g.record(mk("f", "{}")).storm).toBe(false);
    expect(g.record(mk("f", "{}")).storm).toBe(false);
    const v = g.record(mk("f", "{}"));
    expect(v.storm).toBe(true);
    expect(v.count).toBe(3);
  });

  it("treats reordered-but-equivalent arguments as the same call", () => {
    const g = new LoopGuard({ threshold: 2 });
    g.record(mk("f", '{"a":1,"b":2}'));
    expect(g.record(mk("f", '{"b":2,"a":1}')).storm).toBe(true);
  });

  it("does not flag distinct calls", () => {
    const g = new LoopGuard({ threshold: 2 });
    g.record(mk("f", '{"x":1}'));
    expect(g.record(mk("f", '{"x":2}')).storm).toBe(false);
    expect(g.record(mk("g", '{"x":1}')).storm).toBe(false);
  });

  it("evicts old calls outside the window", () => {
    const g = new LoopGuard({ window: 2, threshold: 2 });
    g.record(mk("f", "{}"));
    g.record(mk("other", "{}")); // window now [f, other]
    // The first f has been evicted by the next record, so f won't reach 2.
    g.record(mk("other", "{}")); // window [other, other]
    expect(g.record(mk("f", "{}")).storm).toBe(false);
  });

  it("reset clears the window", () => {
    const g = new LoopGuard({ threshold: 2 });
    g.record(mk("f", "{}"));
    g.reset();
    expect(g.record(mk("f", "{}")).storm).toBe(false);
  });
});

/** Mock adapter that keeps requesting the SAME tool call, then never stops. */
function loopingAdapter(): MockAdapter {
  const adapter = new MockAdapter();
  adapter.chatFn = () =>
    Promise.resolve({
      content: "",
      toolCalls: [mk("spin", '{"q":1}')],
      usage: defaultUsage,
    });
  return adapter;
}

function agentWith(adapter: MockAdapter, onRun: () => void) {
  return new HaloAgentImpl({
    adapter,
    system: "sys",
    tools: { spin: { description: "spins", parameters: {}, execute: () => (onRun(), "ok") } },
  });
}

describe("LoopGuard (session integration, WS-B1)", () => {
  it("reflect: stops executing after a storm and emits loop:detected", async () => {
    let runs = 0;
    const agent = agentWith(loopingAdapter(), () => runs++);
    const events: HaloEvent[] = [];
    agent.observe((e) => events.push(e));

    await agent.generateText("go", { loopGuard: new LoopGuard({ threshold: 3 }), maxSteps: 12 });

    // Calls 1 & 2 run; the 3rd onward is a detected storm → skipped.
    expect(runs).toBe(2);
    expect(events.some((e) => e.type === "loop:detected")).toBe(true);
  });

  it("abort: throws when a storm is detected", async () => {
    const agent = agentWith(loopingAdapter(), () => {});
    await expect(
      agent.generateText("go", {
        loopGuard: new LoopGuard({ threshold: 2, policy: "abort" }),
        maxSteps: 12,
      }),
    ).rejects.toThrow(/loop detected/i);
  });

  it("routes to the HITL gate instead of auto-handling when one is present", async () => {
    let runs = 0;
    let approvals = 0;
    const agent = agentWith(loopingAdapter(), () => runs++);
    const events: HaloEvent[] = [];
    agent.observe((e) => events.push(e));

    await agent.generateText("go", {
      loopGuard: new LoopGuard({ threshold: 2 }),
      approveToolCall: () => {
        approvals++;
        return approvals >= 3 ? { action: "deny", reason: "stop looping" } : { action: "approve" };
      },
      maxSteps: 5,
    });

    // The storm was surfaced…
    expect(events.some((e) => e.type === "loop:detected")).toBe(true);
    // …but the HITL gate (not the guard) decided each call — it ran every time.
    expect(approvals).toBeGreaterThanOrEqual(3);
  });
});
