/**
 * Halo v2.0 showcase — runs fully offline (no API keys) against a tiny mock
 * adapter so you can see the cache-first features without spending tokens:
 *
 *   - inspect()       — dry-run the assembled prefix + Cache Advisor
 *   - observe()       — the S5 event stream + CacheProfiler grade
 *   - @halo-sdk/rag   — a cache-aware retrieval segment (sticky + append-only)
 *   - @halo-sdk/memory — append-only long-term memory segment
 *   - @halo-sdk/eval  — benchmarkCache over a multi-turn scenario
 *
 * Run: pnpm --filter @example/v2-showcase dev
 */
import {
  Halo,
  CacheProfiler,
  type ChatParams,
  type ModelAdapter,
  type Usage,
} from "@halo-sdk/core";
import { CacheAwareRag, type Retriever } from "@halo-sdk/rag";
import { MemoryStore } from "@halo-sdk/memory";
import { benchmarkCache } from "@halo-sdk/eval";

/** A mock adapter that "warms up": the cache hit rate climbs each turn. */
class MockWarmingAdapter implements ModelAdapter {
  readonly modelId = "mock-warming";
  readonly contextWindow = 128_000;
  readonly capabilities = {
    toolUse: true,
    streaming: true,
    caching: { mode: "implicit" as const },
  };
  readonly pricing = { inputPricePer1k: 0.003, cachedInputPricePer1k: 0.0003 };
  private _turn = 0;

  async chat(_params: ChatParams): Promise<{ content: string; toolCalls: []; usage: Usage }> {
    this._turn++;
    const prompt = 1000;
    const hit = Math.min(900, this._turn * 300); // climbs toward a warm cache
    const miss = prompt - hit;
    const usage: Usage = {
      promptTokens: prompt,
      completionTokens: 50,
      caching: { hitTokens: hit, missTokens: miss, hitRate: hit / prompt },
    };
    return { content: `(mock answer for turn ${this._turn})`, toolCalls: [], usage };
  }

  // eslint-disable-next-line require-yield
  async *stream(): AsyncGenerator<never> {
    throw new Error("not used in this demo");
  }
}

const fakeRetriever: Retriever = {
  async retrieve(query, k) {
    return Array.from({ length: k }, (_, i) => ({
      id: `doc-${i}`,
      text: `Relevant passage ${i} for "${query}".`,
    }));
  },
};

async function main(): Promise<void> {
  const halo = new Halo({ adapter: new MockWarmingAdapter() });

  // A system prompt with a deliberate cache anti-pattern (timestamp).
  const agent = halo.agent({
    messages: [
      { role: "system", content: "You are a helpful assistant. Session opened 2026-06-16T09:00." },
    ],
  });

  // 1. Cache-aware RAG + long-term memory as prefix segments.
  const rag = new CacheAwareRag({ retriever: fakeRetriever, k: 2 });
  const memory = new MemoryStore();
  memory.remember("The user prefers concise answers.");
  await rag.update("what is prefix caching?");
  agent.setContextSegments([memory.segment, rag.segment]);

  // 2. Dry-run inspect(): see the advisor flag the timestamp, no model call.
  const report = agent.inspect();
  console.log("\n=== inspect() ===");
  console.log("cached prefix tokens:", report.cachedPrefixTokens);
  console.log(
    "advisor findings:",
    report.advice.map((a) => `${a.severity}:${a.pattern}@${a.location}`),
  );

  // 3. Live observability via the S5 event stream.
  const profiler = new CacheProfiler();
  agent.observe(profiler.observe);
  agent.observe((e) => {
    if (e.type === "cost") console.log(`  cost event: $${e.estimatedUsd?.toFixed(5)}`);
  });

  console.log("\n=== multi-turn run ===");
  for (const q of ["Explain caching.", "Now go deeper.", "Compare to OpenAI."]) {
    const r = await agent.generateText(q);
    console.log(`> ${q} -> ${r.content}`);
  }
  console.log("profile:", profiler.report());

  // 4. Cache cost benchmark (the moat, measured).
  const bench = await benchmarkCache(
    halo.agent({ messages: [{ role: "system", content: "bench" }] }),
    ["turn 1", "turn 2", "turn 3", "turn 4"],
  );
  console.log("\n=== benchmarkCache ===");
  console.log(
    `hitRate=${(bench.hitRate * 100).toFixed(1)}%  grade=${bench.grade}  est=$${bench.estimatedUsd?.toFixed(5)}`,
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
