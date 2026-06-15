---
"@halo-sdk/core": minor
---

S5: observability event spine. New typed `HaloEvent` discriminated union and `EventBus` fan-out, exposed via `HaloAgent.observe(fn)` and `HaloAgent.events()` (pull-based async iterator). The agent emits `turn:start`/`turn:end`, `cache:hit`/`cache:miss`, `cost`, `text-delta`/`reasoning-delta`, and `tool:call`/`tool:result` across both the chat and streaming paths; legacy `cache:miss` agent events are bridged onto the spine. Variants for `loop:*`, `hitl:*`, and `route` are reserved for the upcoming durable-loop, HITL, and gateway workstreams. `setEventClock` allows deterministic timestamps in tests. This is the single stream consumed by `@halo-sdk/otel`, `@halo-sdk/react`, and the gateway.
