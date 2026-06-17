/**
 * Benchmark arms — three ways to drive the same scenario:
 *
 * - `naive`     — mutates the cached prefix every turn (injects a volatile nonce
 *                 into the system prompt), simulating a stateless re-send. This
 *                 is the exact anti-pattern the Cache Advisor flags; hit-rate ≈ 0.
 * - `halo`      — Halo's stable prefix, untouched across turns.
 * - `halo-fold` — stable prefix + cache-preserving SummarizeAppendStrategy, for
 *                 long conversations where the window would otherwise overflow.
 *
 * The variable under test is prefix stability; everything else (tools, RAG,
 * inputs) is held identical across arms.
 */
import { Halo, type HaloAgent, type ModelAdapter } from "@halo-sdk/core";
import { SummarizeAppendStrategy } from "@halo-sdk/strategies";
import { CacheAwareRag, type Retriever, type RagDocument } from "@halo-sdk/rag";
import type { Scenario } from "./scenarios.js";

export interface BuiltArm {
  agent: HaloAgent;
  /** Run before each turn. The naive arm uses it to bust the prefix cache. */
  beforeTurn?: (turnIndex: number, input: string) => Promise<void> | void;
}

export interface Arm {
  name: string;
  build(adapter: ModelAdapter, scenario: Scenario): BuiltArm;
}

/** A dependency-free lexical retriever over a scenario's doc list. */
function docsRetriever(docs: string[]): Retriever {
  const corpus: RagDocument[] = docs.map((text, i) => ({ id: `doc-${i}`, text }));
  return {
    retrieve(query: string, k: number): Promise<RagDocument[]> {
      const q = new Set(query.toLowerCase().match(/\w+/g) ?? []);
      const scored = corpus
        .map((d) => {
          const t = new Set(d.text.toLowerCase().match(/\w+/g) ?? []);
          let overlap = 0;
          for (const w of q) if (t.has(w)) overlap++;
          return { doc: d, overlap };
        })
        .sort((a, b) => b.overlap - a.overlap)
        .slice(0, k)
        .map((s) => s.doc);
      return Promise.resolve(scored);
    },
  };
}

/** Wire a cache-aware RAG segment onto the agent when the scenario uses RAG. */
function attachRag(agent: HaloAgent, scenario: Scenario): (input: string) => Promise<void> {
  const rag = new CacheAwareRag({ retriever: docsRetriever(scenario.ragDocs ?? []), k: 3 });
  agent.setContextSegments([rag.segment]);
  return async (input: string) => {
    await rag.update(input);
  };
}

export const HALO_ARM: Arm = {
  name: "halo",
  build(adapter, scenario) {
    const agent = new Halo({ adapter }).agent({
      messages: [{ role: "system", content: scenario.system }],
      tools: scenario.tools,
    });
    const ragUpdate = scenario.useRag ? attachRag(agent, scenario) : undefined;
    return { agent, beforeTurn: ragUpdate ? (_i, input) => ragUpdate(input) : undefined };
  },
};

export const HALO_FOLD_ARM: Arm = {
  name: "halo-fold",
  build(adapter, scenario) {
    const agent = new Halo({ adapter }).agent({
      messages: [{ role: "system", content: scenario.system }],
      tools: scenario.tools,
      // A deliberately small budget so the long scenario actually folds, letting
      // us show that folding keeps the prefix warm instead of busting it.
      context: new SummarizeAppendStrategy({ maxTokens: 1200 }),
    });
    const ragUpdate = scenario.useRag ? attachRag(agent, scenario) : undefined;
    return { agent, beforeTurn: ragUpdate ? (_i, input) => ragUpdate(input) : undefined };
  },
};

export const NAIVE_ARM: Arm = {
  name: "naive",
  build(adapter, scenario) {
    const agent = new Halo({ adapter }).agent({
      messages: [{ role: "system", content: scenario.system }],
      tools: scenario.tools,
    });
    const ragUpdate = scenario.useRag ? attachRag(agent, scenario) : undefined;
    return {
      agent,
      beforeTurn: async (turnIndex, input) => {
        // Bust the implicit prefix cache: append a per-turn nonce to the system
        // prompt so the request's leading bytes differ every turn.
        agent.setSystem(`${scenario.system}\n[request ${turnIndex}-${Date.now()}]`);
        if (ragUpdate) await ragUpdate(input);
      },
    };
  },
};

export const ARMS: Record<string, Arm> = {
  [NAIVE_ARM.name]: NAIVE_ARM,
  [HALO_ARM.name]: HALO_ARM,
  [HALO_FOLD_ARM.name]: HALO_FOLD_ARM,
};

/** Default arms per scenario. */
export function defaultArms(scenario: Scenario): Arm[] {
  return scenario.useRag ? [NAIVE_ARM, HALO_ARM, HALO_FOLD_ARM] : [NAIVE_ARM, HALO_ARM];
}
