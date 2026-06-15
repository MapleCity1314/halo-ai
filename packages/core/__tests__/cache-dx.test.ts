import { describe, it, expect } from "vitest";
import { HaloAgentImpl } from "../src/session-impl.js";
import { analyzePrefix, CacheProfiler, type HaloEvent } from "../src/index.js";
import { MockAdapter, defaultUsage, sampleToolSpec } from "./mock-adapter.js";

describe("analyzePrefix (Cache Advisor)", () => {
  it("flags an ISO timestamp in the system prompt as an error", () => {
    const advice = analyzePrefix([
      { role: "system", content: "Current time: 2026-06-15T12:00 — be helpful." },
    ]);
    const hit = advice.find((a) => a.pattern === "iso-timestamp");
    expect(hit).toBeDefined();
    expect(hit!.severity).toBe("error");
    expect(hit!.location).toBe("system");
  });

  it("flags a UUID and an email", () => {
    const advice = analyzePrefix([
      { role: "system", content: "user 550e8400-e29b-41d4-a716-446655440000 (a@b.com)" },
    ]);
    expect(advice.some((a) => a.pattern === "uuid")).toBe(true);
    expect(advice.some((a) => a.pattern === "email")).toBe(true);
  });

  it("scans tool descriptions and schemas", () => {
    const advice = analyzePrefix(
      [{ role: "system", content: "clean" }],
      [
        {
          type: "function",
          function: {
            name: "fetch",
            description: "Fetch for session-id 12345",
            parameters: {},
          },
        },
      ],
    );
    const hit = advice.find((a) => a.location === "tool:fetch");
    expect(hit).toBeDefined();
    expect(hit!.pattern).toBe("session-id");
  });

  it("returns no advice for a clean prefix", () => {
    expect(analyzePrefix([{ role: "system", content: "You are a helpful assistant." }])).toEqual(
      [],
    );
  });
});

describe("HaloAgent.inspect (dry-run)", () => {
  it("returns prefix, anchors, breakpoints, token count, and advice without a model call", () => {
    let called = false;
    const adapter = new MockAdapter();
    adapter.chatFn = async () => {
      called = true;
      return { content: "x", toolCalls: [], usage: defaultUsage };
    };
    const agent = new HaloAgentImpl({
      adapter,
      system: "Time is 2026-06-15T09:00.",
      tools: [sampleToolSpec],
    });
    const report = agent.inspect();

    expect(called).toBe(false);
    expect(report.prefix.length).toBeGreaterThan(0);
    expect(report.cachedPrefixTokens).toBeGreaterThan(0);
    expect(Array.isArray(report.breakpoints)).toBe(true); // implicit adapter → []
    expect(report.advice.some((a) => a.pattern === "iso-timestamp")).toBe(true);
  });
});

describe("CacheProfiler", () => {
  it("scores hit rate from the event stream and grades it", () => {
    const profiler = new CacheProfiler();
    const events: HaloEvent[] = [
      { type: "cache:hit", ts: 0, hitTokens: 90, missTokens: 10, hitRate: 0.9 },
      { type: "turn:end", ts: 0, turn: 1, usage: defaultUsage },
      { type: "cost", ts: 0, promptTokens: 100, completionTokens: 10, estimatedUsd: 0.01 },
    ];
    for (const e of events) profiler.observe(e);
    const report = profiler.report();
    expect(report.turns).toBe(1);
    expect(report.hitRate).toBeCloseTo(0.9);
    expect(report.grade).toBe("A");
    expect(report.estimatedUsd).toBeCloseTo(0.01);
  });

  it("grades a cold cache F and resets", () => {
    const profiler = new CacheProfiler();
    profiler.observe({ type: "cache:hit", ts: 0, hitTokens: 0, missTokens: 100, hitRate: 0 });
    expect(profiler.report().grade).toBe("F");
    profiler.reset();
    expect(profiler.report().turns).toBe(0);
    expect(profiler.report().estimatedUsd).toBeNull();
  });

  it("attaches to a live agent via observe()", async () => {
    const adapter = new MockAdapter();
    adapter.chatFn = async () => ({ content: "ok", toolCalls: [], usage: defaultUsage });
    const agent = new HaloAgentImpl({ adapter, system: "sys" });
    const profiler = new CacheProfiler();
    agent.observe(profiler.observe);
    await agent.send("hi");
    const report = profiler.report();
    expect(report.turns).toBe(1);
    expect(report.totalHitTokens).toBe(80); // defaultUsage caching
  });
});
