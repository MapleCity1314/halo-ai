/**
 * Live benchmark harness. Drives one arm through one scenario against the real
 * provider, measuring per-turn cache split, cost, and time-to-first-token.
 *
 * Metrics come from two places:
 * - **TTFT / wall-clock** — timed locally around the streamed response.
 * - **tokens / cost / cache** — read from the agent's `turn:end` + `cost`
 *   observability events, which carry the turn's *aggregate* usage across any
 *   internal tool-loop steps (more accurate than the last raw `done` chunk).
 */
import type { Usage, ModelAdapter } from "@halo-sdk/core";
import type { Scenario } from "./scenarios.js";
import type { Arm } from "./arms.js";
import type { RunMetrics, TurnMetric } from "./metrics.js";

/** Tracks cumulative spend and aborts the run if it exceeds the cap. */
export class Budget {
  spent = 0;
  constructor(public readonly limitUsd: number) {}
  add(usd: number | null): void {
    this.spent += usd ?? 0;
    if (this.spent > this.limitUsd) {
      throw new Error(
        `cost budget exceeded: $${this.spent.toFixed(4)} > $${this.limitUsd.toFixed(4)} — aborting`,
      );
    }
  }
}

export interface RunOptions {
  temperature: number;
  maxSteps: number;
  budget: Budget;
  /** Called after each completed turn (for raw recording + progress). */
  onTurn?: (run: RunMetrics["run"], turn: TurnMetric) => void;
  /** Clock override for tests; defaults to performance.now(). */
  now?: () => number;
}

const isToken = (t: string): boolean => t === "text-delta" || t === "tool-call-delta";

/** Run one repetition of `arm` over `scenario`. */
export async function runArm(
  adapter: ModelAdapter,
  scenario: Scenario,
  arm: Arm,
  run: number,
  opts: RunOptions,
): Promise<RunMetrics> {
  const now = opts.now ?? (() => performance.now());
  const built = arm.build(adapter, scenario);

  let lastUsage: Usage | null = null;
  let lastCost: number | null = null;
  const off = built.agent.observe((e) => {
    if (e.type === "turn:end") lastUsage = e.usage;
    else if (e.type === "cost") lastCost = e.estimatedUsd;
  });

  const turns: TurnMetric[] = [];
  try {
    for (let i = 0; i < scenario.turns.length; i++) {
      const input = scenario.turns[i]!;
      await built.beforeTurn?.(i + 1, input);

      lastUsage = null;
      lastCost = null;

      const t0 = now();
      let ttftMs: number | null = null;
      const stream = built.agent.streamText(input, {
        maxSteps: opts.maxSteps,
        temperature: opts.temperature,
      });
      for await (const chunk of stream.toAsyncIterable()) {
        if (ttftMs === null && isToken(chunk.type)) ttftMs = now() - t0;
      }
      await stream.usage; // ensure the turn fully settled (events have fired)
      const totalMs = now() - t0;

      const usage: Usage = lastUsage ?? { promptTokens: 0, completionTokens: 0 };
      const hit = usage.caching?.hitTokens ?? 0;
      const miss = usage.caching?.missTokens ?? 0;

      const metric: TurnMetric = {
        turn: i + 1,
        coldStart: i === 0,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        cacheHitTokens: hit,
        cacheMissTokens: miss,
        hitRate: hit + miss > 0 ? hit / (hit + miss) : 0,
        costUsd: lastCost,
        ttftMs,
        totalMs,
      };
      turns.push(metric);
      opts.onTurn?.(run, metric);
      opts.budget.add(lastCost);
    }
  } finally {
    off();
  }

  return { arm: arm.name, scenario: scenario.id, run, turns };
}
