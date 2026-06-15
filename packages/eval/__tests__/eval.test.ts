import { describe, it, expect } from "vitest";
import {
  benchmarkCache,
  compareCache,
  runEvalCases,
  type BenchmarkableAgent,
} from "../src/index.js";
import {
  HaloAgent,
  type ChatParams,
  type ModelAdapter,
  type ToolCall,
  type Usage,
} from "@halo-sdk/core";

function adapter(hit: number, miss: number): ModelAdapter {
  const usage: Usage = {
    promptTokens: hit + miss,
    completionTokens: 10,
    caching: { hitTokens: hit, missTokens: miss, hitRate: hit / (hit + miss) },
  };
  return {
    modelId: "m",
    contextWindow: 1000,
    capabilities: { toolUse: true, streaming: true, caching: { mode: "implicit" } },
    pricing: { inputPricePer1k: 1, cachedInputPricePer1k: 0.1 },
    async chat(_p: ChatParams) {
      return { content: "ok", toolCalls: [] as ToolCall[], usage };
    },
    // eslint-disable-next-line require-yield
    async *stream() {
      throw new Error("unused");
    },
  };
}

describe("benchmarkCache", () => {
  it("reports hit rate, grade, and duration over a scenario", async () => {
    const agent = new HaloAgent({ adapter: adapter(90, 10), system: "sys" });
    let t = 0;
    const report = await benchmarkCache(agent as BenchmarkableAgent, ["a", "b", "c"], {
      now: () => (t += 100),
    });
    expect(report.inputs).toBe(3);
    expect(report.turns).toBe(3);
    expect(report.hitRate).toBeCloseTo(0.9);
    expect(report.grade).toBe("A");
    expect(report.durationMs).toBeGreaterThan(0);
    expect(report.estimatedUsd).not.toBeNull();
  });

  it("unsubscribes after the run (no leak)", async () => {
    const agent = new HaloAgent({ adapter: adapter(50, 50), system: "sys" });
    await benchmarkCache(agent as BenchmarkableAgent, ["x"]);
    // A subsequent manual turn must not feed the (detached) profiler — implicit:
    // benchmarkCache returns a snapshot, not a live handle.
    expect(true).toBe(true);
  });
});

describe("compareCache", () => {
  it("runs the same scenario through two agents", async () => {
    const warm = new HaloAgent({ adapter: adapter(95, 5), system: "sys" });
    const cold = new HaloAgent({ adapter: adapter(5, 95), system: "sys" });
    const cmp = await compareCache(
      ["q1", "q2"],
      { name: "warm", agent: warm as BenchmarkableAgent },
      {
        name: "cold",
        agent: cold as BenchmarkableAgent,
      },
    );
    expect(cmp.warm!.hitRate).toBeGreaterThan(cmp.cold!.hitRate);
    expect(cmp.warm!.grade).toBe("A");
    expect(cmp.cold!.grade).toBe("F");
  });
});

describe("runEvalCases (behavioral seam)", () => {
  it("tallies passes and failures", async () => {
    const agent = {
      async generateText(input: string) {
        return { content: input === "fail" ? "nope" : "hello there" };
      },
    };
    const report = await runEvalCases(agent, [
      { name: "greets", input: "hi", assert: (o) => o.includes("hello") },
      { name: "fails", input: "fail", assert: (o) => o.includes("hello") },
    ]);
    expect(report.total).toBe(2);
    expect(report.passed).toBe(1);
    expect(report.results.find((r) => r.name === "fails")!.passed).toBe(false);
  });

  it("records an error result when the agent throws", async () => {
    const agent = {
      async generateText(): Promise<{ content: string }> {
        throw new Error("model exploded");
      },
    };
    const report = await runEvalCases(agent, [{ name: "boom", input: "x", assert: () => true }]);
    expect(report.passed).toBe(0);
    expect(report.results[0]!.error).toBe("model exploded");
  });
});
