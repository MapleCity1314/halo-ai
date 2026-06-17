# @halo-sdk/eval

## 2.0.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @halo-sdk/core@1.2.0

## 1.0.0

### Minor Changes

- 4e91ce0: WS-COST-BENCH: cache cost benchmark + behavioral-eval seam. New `@halo-sdk/eval` package. `benchmarkCache(agent, inputs)` drives an agent through a multi-turn scenario and reports the prefix-cache moat as evidence — hit rate, token split, estimated spend, A–F grade, duration. `compareCache(scenario, a, b)` runs the same scenario through two agents (e.g. truncate vs. summarize-append) to show cache-preserving context retains hit-rate where naive truncation collapses it. `runEvalCases(agent, cases)` is a deliberately thin behavioral seam — for real quality eval, point promptfoo or vitest at the agent.

### Patch Changes

- Updated dependencies [99a5757]
- Updated dependencies [1a30ea4]
- Updated dependencies [05df3e8]
- Updated dependencies [7d7f5ce]
- Updated dependencies [bd9af99]
- Updated dependencies [293a22a]
- Updated dependencies [205e9f1]
- Updated dependencies [cdea10d]
- Updated dependencies [1da73cf]
- Updated dependencies [b89a4dd]
- Updated dependencies [1419d96]
- Updated dependencies [4671012]
  - @halo-sdk/core@1.1.0
