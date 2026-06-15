import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { HaloAgentImpl } from "../src/session-impl.js";
import { SharedPrefixKeepAlive, setEventClock } from "../src/index.js";
import { MockAdapter, defaultUsage } from "./mock-adapter.js";

describe("adaptive keepAlive", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    setEventClock(() => Date.now());
  });

  it("pings with max_tokens:1 when idle", async () => {
    const adapter = new MockAdapter();
    const calls: unknown[] = [];
    adapter.chatFn = async (p) => {
      calls.push(p.options);
      return { content: "", toolCalls: [], usage: defaultUsage };
    };
    const agent = new HaloAgentImpl({ adapter, system: "sys" });
    let now = 0;
    setEventClock(() => now);

    const { stop } = agent.keepAlive({ intervalMs: 1000 });
    now = 5000; // far past last activity (0) → not skipped
    await vi.advanceTimersByTimeAsync(1000);
    stop();

    expect(calls.length).toBe(1);
    expect(calls[0]).toEqual({ maxTokens: 1 });
  });

  it("skips the ping when a real turn happened within the interval", async () => {
    const adapter = new MockAdapter();
    let pings = 0;
    adapter.chatFn = async (p) => {
      if (p.history.at(-1)?.content === "ping") pings++;
      return { content: "ok", toolCalls: [], usage: defaultUsage };
    };
    const agent = new HaloAgentImpl({ adapter, system: "sys" });
    let now = 0;
    setEventClock(() => now);

    await agent.send("hi"); // sets last activity at now=0
    const { stop } = agent.keepAlive({ intervalMs: 1000 });
    now = 500; // within interval → skip
    await vi.advanceTimersByTimeAsync(1000);
    stop();

    expect(pings).toBe(0);
  });
});

describe("SharedPrefixKeepAlive", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("runs one timer for many sessions and stops on last release", async () => {
    const adapter = new MockAdapter();
    let pings = 0;
    adapter.chatFn = async () => {
      pings++;
      return { content: "", toolCalls: [], usage: defaultUsage };
    };
    const warm = new SharedPrefixKeepAlive(adapter, [{ role: "system", content: "sys" }], {
      intervalMs: 1000,
    });
    const relA = warm.acquire();
    const relB = warm.acquire();
    expect(warm.refCount).toBe(2);

    await vi.advanceTimersByTimeAsync(1000);
    expect(pings).toBe(1); // single shared ping, not one per session

    relA();
    expect(warm.refCount).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(pings).toBe(2); // still warming for B

    relB();
    expect(warm.refCount).toBe(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(pings).toBe(2); // stopped
  });

  it("release is idempotent", () => {
    const adapter = new MockAdapter();
    adapter.chatFn = async () => ({ content: "", toolCalls: [], usage: defaultUsage });
    const warm = new SharedPrefixKeepAlive(adapter, []);
    const rel = warm.acquire();
    rel();
    rel();
    expect(warm.refCount).toBe(0);
  });
});
