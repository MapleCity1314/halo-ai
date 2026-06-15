# @halo-sdk/eval

Two things, deliberately scoped:

1. **Cache cost benchmark** — the differentiated "evidence" that proves Halo's prefix-cache moat. `benchmarkCache(agent, inputs)` drives an agent through a multi-turn scenario and reports hit rate, token split, estimated spend, and an A–F grade. `compareCache(scenario, a, b)` runs the same scenario through two agents — e.g. to show `SummarizeAppendStrategy` retains hit-rate where naive truncation collapses it.

2. **Behavioral-eval seam** — a thin `runEvalCases(agent, cases)` harness. For real behavioral/quality evaluation (LLM-as-judge, datasets, regression gates), point **promptfoo** or **vitest** at your agent. Halo does not reimplement generic eval.

## Usage

```ts
import { benchmarkCache, compareCache, runEvalCases } from "@halo-sdk/eval";

const report = await benchmarkCache(agent, [
  "Summarize the cache design.",
  "Now expand on breakpoints.",
  "And how does it compare to OpenAI?",
]);
console.log(report.hitRate, report.grade, report.estimatedUsd);

const cmp = await compareCache(
  scenario,
  { name: "truncate", agent: a },
  { name: "summarize", agent: b },
);

const evalReport = await runEvalCases(agent, [
  { name: "greets", input: "say hi", assert: (out) => out.toLowerCase().includes("hi") },
]);
```
