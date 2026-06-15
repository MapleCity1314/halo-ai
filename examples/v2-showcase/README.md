# @example/v2-showcase

An **offline** tour of the Halo v2.0 cache-first features — no API keys, no network. It runs against a tiny mock adapter whose simulated cache hit rate warms up over turns, so you can see the numbers move.

```bash
pnpm --filter @example/v2-showcase dev
```

Demonstrates:

- `agent.inspect()` — dry-run the assembled prefix and the **Cache Advisor** (flags the deliberate timestamp in the system prompt).
- `agent.observe()` — the S5 `HaloEvent` stream + `CacheProfiler` (A–F grade).
- `@halo-sdk/rag` `CacheAwareRag` and `@halo-sdk/memory` `MemoryStore` attached as prefix cache segments.
- `@halo-sdk/eval` `benchmarkCache()` over a multi-turn scenario.

Swap `MockWarmingAdapter` for a real one (`@halo-sdk/adapters`) and a key to see live numbers.
