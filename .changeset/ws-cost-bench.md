---
"@halo-sdk/eval": minor
---

WS-COST-BENCH: cache cost benchmark + behavioral-eval seam. New `@halo-sdk/eval` package. `benchmarkCache(agent, inputs)` drives an agent through a multi-turn scenario and reports the prefix-cache moat as evidence — hit rate, token split, estimated spend, A–F grade, duration. `compareCache(scenario, a, b)` runs the same scenario through two agents (e.g. truncate vs. summarize-append) to show cache-preserving context retains hit-rate where naive truncation collapses it. `runEvalCases(agent, cases)` is a deliberately thin behavioral seam — for real quality eval, point promptfoo or vitest at the agent.
