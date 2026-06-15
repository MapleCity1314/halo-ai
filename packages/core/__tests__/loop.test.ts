import { describe, it, expect } from "vitest";
import { HaloAgentImpl } from "../src/session-impl.js";
import type { HaloEvent } from "../src/index.js";
import { MockAdapter, defaultUsage, sampleToolCall } from "./mock-adapter.js";

function toolLoopAdapter(): MockAdapter {
  const adapter = new MockAdapter();
  let turn = 0;
  adapter.chatFn = async () => {
    turn++;
    return turn === 1
      ? { content: "", toolCalls: [sampleToolCall], usage: defaultUsage }
      : { content: "done", toolCalls: [], usage: defaultUsage };
  };
  return adapter;
}

describe("WS-LOOP fault tolerance", () => {
  it("skip policy (default) records a throwing tool's error and continues", async () => {
    const adapter = toolLoopAdapter();
    const events: HaloEvent[] = [];
    let captured: { role: string; content: unknown }[] = [];
    adapter.chatFn = (() => {
      let turn = 0;
      return async (p: { history: { role: string; content: unknown }[] }) => {
        turn++;
        if (turn === 1) return { content: "", toolCalls: [sampleToolCall], usage: defaultUsage };
        captured = p.history;
        return { content: "recovered", toolCalls: [], usage: defaultUsage };
      };
    })();

    const agent = new HaloAgentImpl({
      adapter,
      system: "sys",
      tools: {
        get_weather: {
          description: "w",
          parameters: {},
          execute: () => {
            throw new Error("network down");
          },
        },
      },
    });
    agent.observe((e) => events.push(e));

    const result = await agent.generateText("weather?"); // default policy: skip
    expect(result.content).toBe("recovered");
    const toolMsg = captured.find((m) => m.role === "tool");
    expect(String(toolMsg!.content)).toContain("ERROR: network down");
    expect(events.some((e) => e.type === "tool:error")).toBe(true);
    expect(events.some((e) => e.type === "loop:error" && e.policy === "skip")).toBe(true);
    expect(events.some((e) => e.type === "loop:step")).toBe(true);
  });

  it("abort policy re-throws the tool error", async () => {
    const adapter = toolLoopAdapter();
    const agent = new HaloAgentImpl({
      adapter,
      system: "sys",
      tools: {
        get_weather: {
          description: "w",
          parameters: {},
          execute: () => {
            throw new Error("boom");
          },
        },
      },
    });
    await expect(agent.generateText("x", { errorPolicy: "abort" })).rejects.toThrow("boom");
  });

  it("retries a throwing tool before giving up", async () => {
    const adapter = toolLoopAdapter();
    let attempts = 0;
    const agent = new HaloAgentImpl({
      adapter,
      system: "sys",
      tools: {
        get_weather: {
          description: "w",
          parameters: {},
          execute: () => {
            attempts++;
            if (attempts < 3) throw new Error("flaky");
            return "ok-after-retry";
          },
        },
      },
    });
    await agent.generateText("x", { maxToolRetries: 3 });
    expect(attempts).toBe(3);
  });
});

describe("WS-LOOP durable snapshot/restore", () => {
  it("round-trips log + stats + prefix fingerprint", async () => {
    const adapter = new MockAdapter();
    adapter.chatFn = async () => ({ content: "hi", toolCalls: [], usage: defaultUsage });
    const a = new HaloAgentImpl({ adapter, system: "sys" });
    await a.send("hello");

    const snap = a.snapshot();
    expect(snap.version).toBe(1);
    expect(snap.stats.turns).toBe(1);
    expect(snap.messages.length).toBeGreaterThan(0);
    expect(typeof snap.prefixFingerprint).toBe("string");
    // JSON-serializable
    expect(() => JSON.stringify(snap)).not.toThrow();

    const b = new HaloAgentImpl({ adapter, system: "sys" });
    b.restore(snap);
    expect(b.stats.turns).toBe(1);
  });

  it("emits a cold-start cache:miss when the prefix changed since the snapshot", async () => {
    const adapter = new MockAdapter();
    adapter.chatFn = async () => ({ content: "x", toolCalls: [], usage: defaultUsage });
    const a = new HaloAgentImpl({ adapter, system: "original" });
    await a.send("hi");
    const snap = a.snapshot();

    const b = new HaloAgentImpl({ adapter, system: "DIFFERENT prefix" });
    const events: HaloEvent[] = [];
    b.observe((e) => events.push(e));
    b.restore(snap);
    expect(events.some((e) => e.type === "loop:resumed")).toBe(true);
    expect(events.some((e) => e.type === "cache:miss")).toBe(true);
  });
});
