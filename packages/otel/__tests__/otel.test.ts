import { describe, it, expect } from "vitest";
import { withRetry, withTelemetry, type GenAISpan } from "../src/index.js";
import type { ChatParams, ModelAdapter, TurnChunk, Usage } from "@halo-sdk/core";

const usage: Usage = {
  promptTokens: 100,
  completionTokens: 20,
  caching: { hitTokens: 80, missTokens: 20, hitRate: 0.8 },
};

function base(opts?: {
  failTimes?: number;
  failStream?: number;
}): ModelAdapter & { chatCalls: number; streamCalls: number } {
  let chatCalls = 0;
  let streamCalls = 0;
  return {
    get chatCalls() {
      return chatCalls;
    },
    get streamCalls() {
      return streamCalls;
    },
    modelId: "test-model",
    contextWindow: 1000,
    capabilities: { toolUse: true, streaming: true, caching: { mode: "implicit" } },
    pricing: { inputPricePer1k: 1, cachedInputPricePer1k: 0.1 },
    async chat(_p: ChatParams) {
      chatCalls++;
      if (opts?.failTimes && chatCalls <= opts.failTimes) throw new Error("transient");
      return { content: "ok", toolCalls: [], usage };
    },
    async *stream(_p: ChatParams): AsyncGenerator<TurnChunk> {
      streamCalls++;
      if (opts?.failStream && streamCalls <= opts.failStream) throw new Error("stream transient");
      yield { type: "text-delta", delta: "hi" };
      yield { type: "done", usage };
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

describe("withTelemetry", () => {
  it("emits a GenAI-semconv span for chat with token + cache attributes", async () => {
    const spans: GenAISpan[] = [];
    let t = 0;
    const adapter = withTelemetry(base(), {
      system: "anthropic",
      onSpan: (s) => spans.push(s),
      now: () => (t += 5),
    });
    await adapter.chat({ prefix: [], history: [] });
    expect(spans).toHaveLength(1);
    expect(spans[0]!.attributes["gen_ai.system"]).toBe("anthropic");
    expect(spans[0]!.attributes["gen_ai.request.model"]).toBe("test-model");
    expect(spans[0]!.attributes["gen_ai.usage.input_tokens"]).toBe(100);
    expect(spans[0]!.attributes["halo.cache.hit_tokens"]).toBe(80);
    expect(spans[0]!.durationMs).toBeGreaterThan(0);
  });

  it("emits a span with an error attribute on failure", async () => {
    const spans: GenAISpan[] = [];
    const adapter = withTelemetry(base({ failTimes: 99 }), { onSpan: (s) => spans.push(s) });
    await expect(adapter.chat({ prefix: [], history: [] })).rejects.toThrow("transient");
    expect(spans[0]!.error).toBe("transient");
  });

  it("emits a span for a stream and captures done usage", async () => {
    const spans: GenAISpan[] = [];
    const adapter = withTelemetry(base(), { onSpan: (s) => spans.push(s) });
    for await (const _ of adapter.stream({ prefix: [], history: [] })) void _;
    expect(spans[0]!.name).toBe("stream");
    expect(spans[0]!.attributes["gen_ai.usage.output_tokens"]).toBe(20);
  });

  it("preserves adapter identity and pricing", () => {
    const adapter = withTelemetry(base(), { onSpan: () => {} });
    expect(adapter.modelId).toBe("test-model");
    expect(adapter.pricing!.inputPricePer1k).toBe(1);
  });
});

describe("withRetry", () => {
  it("retries chat with backoff and eventually succeeds", async () => {
    const b = base({ failTimes: 2 });
    const adapter = withRetry(b, { maxRetries: 3, baseDelayMs: 0 });
    const r = await adapter.chat({ prefix: [], history: [] });
    expect(r.content).toBe("ok");
    expect(b.chatCalls).toBe(3); // 2 failures + 1 success
  });

  it("gives up after maxRetries", async () => {
    const adapter = withRetry(base({ failTimes: 99 }), { maxRetries: 1, baseDelayMs: 0 });
    await expect(adapter.chat({ prefix: [], history: [] })).rejects.toThrow("transient");
  });

  it("respects isRetryable", async () => {
    const b = base({ failTimes: 99 });
    const adapter = withRetry(b, { maxRetries: 5, baseDelayMs: 0, isRetryable: () => false });
    await expect(adapter.chat({ prefix: [], history: [] })).rejects.toThrow("transient");
    expect(b.chatCalls).toBe(1); // not retried
  });

  it("retries a stream that fails before the first chunk", async () => {
    const b = base({ failStream: 1 });
    const adapter = withRetry(b, { maxRetries: 2, baseDelayMs: 0 });
    const chunks: TurnChunk[] = [];
    for await (const c of adapter.stream({ prefix: [], history: [] })) chunks.push(c);
    expect(chunks.some((c) => c.type === "text-delta")).toBe(true);
    expect(b.streamCalls).toBe(2);
  });

  it("uses a custom sleep (deterministic backoff)", async () => {
    const delays: number[] = [];
    const adapter = withRetry(base({ failTimes: 2 }), {
      maxRetries: 3,
      baseDelayMs: 100,
      sleep: async (ms) => void delays.push(ms),
    });
    await adapter.chat({ prefix: [], history: [] });
    expect(delays).toEqual([100, 200]); // exponential
  });
});
