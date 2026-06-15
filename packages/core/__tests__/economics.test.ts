import { describe, it, expect } from "vitest";
import { HaloAgentImpl } from "../src/session-impl.js";
import type {
  ChatParams,
  ModelAdapter,
  ModelCapabilities,
  PricingInfo,
  Usage,
} from "../src/index.js";

/** Adapter with an explicit-cache write premium, scripted usage per call. */
class WritePremiumAdapter implements ModelAdapter {
  readonly modelId = "explicit-mock";
  readonly contextWindow = 128_000;
  readonly capabilities: ModelCapabilities = {
    toolUse: false,
    streaming: false,
    caching: { mode: "explicit", maxBreakpoints: 4 },
  };
  readonly pricing: PricingInfo = {
    inputPricePer1k: 0.01,
    cachedInputPricePer1k: 0.001,
    cacheWritePricePer1k: 0.0125, // 1.25× premium
  };
  queue: Usage[] = [];
  async chat(_params: ChatParams) {
    const usage = this.queue.shift() ?? { promptTokens: 0, completionTokens: 0 };
    return { content: "ok", toolCalls: [], usage };
  }
  async *stream() {
    yield { type: "done" as const, usage: { promptTokens: 0, completionTokens: 0 } };
  }
}

describe("WS3.5b cache economics (net of write premium)", () => {
  it("reports negative savings on the cold write turn, positive after reuse", async () => {
    const adapter = new WritePremiumAdapter();
    // Turn 1: cold write of 1000 tokens (no hits).
    adapter.queue.push({
      promptTokens: 1000,
      completionTokens: 10,
      caching: { hitTokens: 0, missTokens: 1000, hitRate: 0, writeTokens: 1000 },
    });
    // Turns 2-4: full cache hits, no further writes.
    for (let i = 0; i < 3; i++) {
      adapter.queue.push({
        promptTokens: 1000,
        completionTokens: 10,
        caching: { hitTokens: 1000, missTokens: 0, hitRate: 1, writeTokens: 0 },
      });
    }

    const agent = new HaloAgentImpl({ adapter, system: "sys" });

    await agent.send("1");
    // write premium = 1000/1000 * (0.0125 - 0.01) = 0.0025; no read savings yet.
    expect(agent.stats.caching!.estimatedSavingsUsd).toBeCloseTo(-0.0025);
    expect(agent.stats.caching!.totalCacheWriteTokens).toBe(1000);

    await agent.send("2");
    await agent.send("3");
    await agent.send("4");
    // gross read savings = 3000/1000 * (0.01 - 0.001) = 0.027; minus 0.0025 premium.
    expect(agent.stats.caching!.estimatedSavingsUsd).toBeCloseTo(0.027 - 0.0025);
  });

  it("treats writes as free (gross == net) when no write price is set", async () => {
    const adapter = new WritePremiumAdapter();
    adapter.pricing.cacheWritePricePer1k = undefined;
    adapter.queue.push({
      promptTokens: 1000,
      completionTokens: 10,
      caching: { hitTokens: 1000, missTokens: 0, hitRate: 1, writeTokens: 1000 },
    });
    const agent = new HaloAgentImpl({ adapter, system: "sys" });
    await agent.send("1");
    expect(agent.stats.caching!.estimatedSavingsUsd).toBeCloseTo(0.009);
  });
});
