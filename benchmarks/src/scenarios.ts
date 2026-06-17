/**
 * Benchmark scenarios. A scenario is pure data: a stable system prompt, a set of
 * tools (with deterministic executors so we never depend on real APIs), and an
 * ordered list of user turns. The arms (`arms.ts`) decide how the agent treats
 * the prefix; the scenario decides what conversation drives it.
 */
import type { ToolDefinition } from "@halo-sdk/core";

export interface Scenario {
  id: string;
  description: string;
  /** Stable system prompt — the bulk of the cacheable prefix. */
  system: string;
  /** Tools available every turn (deterministic, offline executors). */
  tools: Record<string, ToolDefinition>;
  /** Ordered user inputs; each is one benchmark "turn". */
  turns: string[];
  /** When true, arms that support it attach a cache-aware RAG segment. */
  useRag?: boolean;
  /** Documents the RAG retriever can return (for `useRag`). */
  ragDocs?: string[];
}

/** A long, stable system prompt — realistic agent guidelines that should cache. */
const AGENT_GUIDE = `You are Halo Assistant, a meticulous engineering aide.

Guidelines:
- Prefer precise, concise answers. Cite tool output when you use a tool.
- When a question needs current weather or arithmetic, call the matching tool
  rather than guessing. Never fabricate tool output.
- Keep a professional, neutral tone. Avoid filler.
- If a request is ambiguous, state your assumption in one sentence, then proceed.
- Units: temperatures in Celsius, distances in kilometers unless asked otherwise.
- You have no memory between sessions except what appears in this conversation.`;

const weather: ToolDefinition = {
  description: "Get the current weather for a city.",
  parameters: {
    type: "object",
    properties: { city: { type: "string", description: "City name." } },
    required: ["city"],
  },
  // Deterministic pseudo-weather so the benchmark never hits a real API.
  execute: (args: Record<string, unknown>) => {
    const city = String(args.city ?? "unknown");
    const temp = 15 + (city.length % 10);
    return `${city}: ${temp}°C, partly cloudy.`;
  },
};

const calculator: ToolDefinition = {
  description: "Evaluate a simple arithmetic expression (e.g. '3 * (4 + 5)').",
  parameters: {
    type: "object",
    properties: { expression: { type: "string", description: "Arithmetic expression." } },
    required: ["expression"],
  },
  execute: (args: Record<string, unknown>) => {
    const expr = String(args.expression ?? "");
    if (!/^[\d+\-*/().\s]+$/.test(expr))
      return `Refused: unsafe expression ${JSON.stringify(expr)}`;
    try {
      // Constrained to digits/operators by the guard above.
      const value = Function(`"use strict";return (${expr})`)() as number;
      return `${expr} = ${value}`;
    } catch {
      return `Could not evaluate: ${expr}`;
    }
  },
};

/** S1 — multi-turn tool-calling loop. The primary cost/latency scenario. */
export const S1_TOOL_LOOP: Scenario = {
  id: "s1-tool-loop",
  description: "Multi-turn agent loop with weather + calculator tools.",
  system: AGENT_GUIDE,
  tools: { weather, calculator },
  turns: [
    "What's the weather in Paris right now?",
    "And in Tokyo?",
    "Which of those two is warmer, and by how many degrees? Use the calculator.",
    "If I pack for the warmer city, compute 3 shirts × 2 + 1 jacket as a total item count.",
    "What's the weather in Reykjavik?",
    "Compare Reykjavik to Paris — compute the difference with the calculator.",
    "Summarize the three cities' temperatures in one sentence.",
    "What's the weather in Singapore?",
    "Compute the average of all four cities' temperatures.",
    "Give me a final one-line travel tip based on everything above.",
  ],
};

/** S2 — long-context growth with a cache-aware RAG segment. */
export const S2_RAG_GROWTH: Scenario = {
  id: "s2-rag-growth",
  description: "Long conversation with a sticky RAG context segment.",
  system: AGENT_GUIDE,
  tools: { calculator },
  useRag: true,
  ragDocs: [
    "Prefix caching bills cached input tokens at roughly 10% of the uncached rate.",
    "A cache hit requires the request's leading bytes to match a prior request exactly.",
    "Anthropic uses explicit cache_control breakpoints; DeepSeek/OpenAI cache implicitly.",
    "Cache writes carry a premium on explicit providers (~1.25x input).",
    "Keeping retrieved context append-only preserves the warm prefix across turns.",
  ],
  turns: [
    "Explain prefix caching in two sentences.",
    "How much cheaper are cached input tokens, roughly?",
    "What exactly has to match for a cache hit?",
    "How does Anthropic differ from DeepSeek here?",
    "Is there a downside to cache writes?",
    "Compute the break-even reuse count if a write costs 1.25 and a read saves 0.9 — express as 1.25 / 0.9.",
    "Why keep retrieved context append-only?",
    "Summarize everything you've told me about caching so far.",
    "Compute 0.1 * 100 to show the cached-token discount as a percentage.",
    "Give a one-line rule of thumb for cache-friendly prompts.",
  ],
};

export const SCENARIOS: Record<string, Scenario> = {
  [S1_TOOL_LOOP.id]: S1_TOOL_LOOP,
  [S2_RAG_GROWTH.id]: S2_RAG_GROWTH,
};
