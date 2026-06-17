# @halo-sdk/core

## 1.2.1

### Patch Changes

- ffd0084: `discoverSkills()` now parses YAML **block-scalar** frontmatter — folded (`description: >`) and literal (`description: |`) — not just inline values. Many community skills from the `npx skills` ecosystem write multi-line folded descriptions; previously their `description` was read as just `>`, corrupting the cached prefix text. Inline quoted/plain values are unchanged.

## 1.2.0

### Minor Changes

- Add durable, crash-safe loops. A new injectable `StateStore` interface with a default `JsonlFileStore` (write-ahead append + atomic snapshot with `.bak`) and an `InMemoryStateStore` persists each turn's messages; resume on a fresh agent with `restoreFromStore()`. A new pure `healMessages()` repairs orphaned tool-call/result pairing and runs automatically on `restore()`/`restoreFromStore()` and before every send, so a snapshot taken mid-loop (or an externally hydrated log) can't be rejected by the provider. Emits `messages:healed` and (for store resume) `loop:resumed` events. Also exports `atomicWriteFile`/`backupFile`.
- Add `LoopGuard`, a storm-breaker that detects the model repeating the same tool call (compared by a canonical, key-sorted argument fingerprint) and breaks the loop per a configurable policy (`reflect` / `skip` / `abort`). Pass it via `generateText({ loopGuard })`. When a human-in-the-loop `approveToolCall` gate is present, a detected loop is surfaced as a `loop:detected` event and routed to that gate instead of being auto-handled.
- Tool-call repair now runs in the **streaming** tool loop, not just the non-streaming path, and gains **scavenging**: a tool call the model leaked into its text or reasoning channel (instead of emitting it natively) is recovered and executed. The `RepairStrategy.repair()` signature gains an optional `reasoningContent` argument (backward-compatible), and `BasicRepair` implements scavenging — from reasoning always, and from the text channel only when no structured tool call was emitted, to avoid mistaking an illustrative JSON snippet for a real call.

## 1.1.0

### Minor Changes

- 99a5757: S5: observability event spine. New typed `HaloEvent` discriminated union and `EventBus` fan-out, exposed via `HaloAgent.observe(fn)` and `HaloAgent.events()` (pull-based async iterator). The agent emits `turn:start`/`turn:end`, `cache:hit`/`cache:miss`, `cost`, `text-delta`/`reasoning-delta`, and `tool:call`/`tool:result` across both the chat and streaming paths; legacy `cache:miss` agent events are bridged onto the spine. Variants for `loop:*`, `hitl:*`, and `route` are reserved for the upcoming durable-loop, HITL, and gateway workstreams. `setEventClock` allows deterministic timestamps in tests. This is the single stream consumed by `@halo-sdk/otel`, `@halo-sdk/react`, and the gateway.
- 1a30ea4: WS-CACHEDX: cache developer experience. New `analyzePrefix()` Cache Advisor statically scans the assembled prefix (system + few-shots) and tool descriptions/schemas for cache anti-patterns — timestamps, UUIDs, emails, session/request ids, long numeric ids that silently bust the prefix cache — returning actionable advice. New `HaloAgent.inspect()` is a dry-run (no model call) that returns the assembled prefix/history, cache anchors, the breakpoint allocation, an estimated cached-prefix token count, and the advisor findings. New `CacheProfiler` subscribes to the event stream and reports a live hit rate, token split, estimated spend, and an A–F cacheability grade.
- 05df3e8: WS-HITL: human-in-the-loop. `generateText()` gains an `approveToolCall` gate called before each tool runs, returning `approve`, `deny` (records the reason as the tool result and continues), or `edit` (substitute the tool arguments). Emits `hitl:pending` / `hitl:resolved` events. Cache-safe by construction — the approval pause makes no model call, so the prefix cache stays warm.
- 7d7f5ce: WS-LOOP: durable & fault-tolerant loop. `generateText()` gains a per-step error policy — `skip` (default; a throwing tool is recorded as an error result and the loop continues, 报错不中断) or `abort` (re-throw) — plus `maxToolRetries` for transient failures. The loop emits `loop:step`, `tool:error`, and `loop:error` events. New `HaloAgent.snapshot()` / `restore()` capture a JSON-serializable checkpoint (conversation log + cumulative stats + prefix fingerprint); on restore, a mismatched prefix fingerprint emits a cold-start `cache:miss` so the resume cost is visible, and a `loop:resumed` event fires.
- bd9af99: WS-SKILLS: cache-friendly skill authoring. `SkillMetadata` gains optional `modalities` (`vision`/`audio`/`file`) and `requiresApproval`, parsed from `SKILL.md` frontmatter (`modalities:`, `requires_approval:`) by `discoverSkills` — so the engine can gate a skill on adapter capabilities and route dangerous skills through the WS-HITL approval gate. New `analyzeSkill()` lints a skill's name/description (which enter the cached prefix) for cache anti-patterns, for CI use. Adds an authoring guide (`docs/skills-authoring.md`): keep frontmatter stable (it's cached), put runtime detail in the on-demand body, and leverage memory/RAG/multimodal/durable-loop.
- 293a22a: WS3.5a: cache-preserving context management. New `SummarizeAppendStrategy` folds the oldest messages into a single stable summary kept at the front of history and lets the recent tail grow append-only — so the assembled prefix stays byte-stable between folds and the provider cache stays warm, instead of being silently busted by mid-history truncation. The summary only grows (never re-summarized from scratch). Core's `CacheMissReason` gains a `truncation-induced` type, and the session now emits a `cache:miss` with that reason whenever a context strategy edits history, making the cost of truncation visible.
- 205e9f1: WS3.5b: cache economics net of the write premium. `Usage.caching.writeTokens` and `PricingInfo.cacheWritePricePer1k` are added; `SessionStats.caching.totalCacheWriteTokens` is tracked and `estimatedSavingsUsd` is now **net** — gross read savings minus the cache-write premium, so it can go negative below the break-even reuse count instead of over-reporting. The Anthropic adapter populates `writeTokens` from `cache_creation_input_tokens` and declares a 1.25× write price; implicit providers leave writes free (gross == net).
- cdea10d: WS3.5d: adaptive keep-alive + shared prefix. `keepAlive()` is now adaptive — it skips the ping when a real turn happened within the interval (that turn already kept the cache warm) and requests only `max_tokens: 1`, so idle warming costs a single output token instead of a full billed generation. Accepts an options object (`{ intervalMs, skipIfActiveWithinMs }`) alongside the legacy number form. New `SharedPrefixKeepAlive` runs one cluster-wide warming timer for a prefix shared by many sessions (ref-counted acquire/release) instead of N independent timers.
- 1da73cf: WS3.5e: fingerprint determinism + per-segment telemetry. New `stableStringify` canonicalizes object keys at every depth; `StablePrefix` fingerprints now sort tools by name and canonicalize JSON-Schema key order, so incidental reordering no longer registers as a spurious cache miss. New `SegmentTelemetry` + `HaloAgent.segmentTelemetry()` report per-cache-segment `assembles` vs `invalidations`, surfacing "dead" RAG/memory blocks that bust the cache every turn without earning reuse.
- b89a4dd: WS5: reasoning / thinking content. Adds `reasoning-delta` / `reasoning-done` stream chunks, `Usage.reasoningTokens`, and optional `reasoning` on the adapter `chat()` return and `TurnResult`. The session persists reasoning as a leading `reasoning` content part on the assistant message so providers that require echoing thinking back (Anthropic extended thinking) get it automatically; plain-text turns stay byte-identical strings. The Anthropic adapter gains a `thinking: { budgetTokens }` option, parses/streams thinking blocks (incl. signature), and echoes persisted reasoning back as `thinking` blocks.
- 1419d96: WS6: real tokenizer. New `@halo-sdk/tokenizer` package provides a pluggable `Tokenizer` interface, a dependency-free `ApproxTokenizer` (BPE approximation that costs punctuation/digits/CJK realistically), and a lazy `createGptTokenizer()` backed by the optional `gpt-tokenizer` peer dep. `installTokenizer()` wires it into core. Core's `estimateTokens` is now pluggable via the new `setTokenCounter` / `TokenCounter` export, falling back to the `chars / 4` heuristic when none is installed.
- 4671012: WS7: cache-aware RAG + memory. Two new packages build on `StableContext` segments and the new public `HaloAgent.setContextSegments()`.

  `@halo-sdk/rag` — `CacheAwareRag` turns a `Retriever` into a reusable cache segment with two cache-preserving policies: **sticky retrieval** (near-duplicate consecutive queries skip re-retrieval, leaving the segment and downstream cache untouched) and **append-only growth** (a result set that extends the previous one appends rather than rebuilds, keeping the cached prefix valid). `Embedder`/`VectorStore`/`Retriever` are seams; `MemoryVectorStore` (cosine) + `VectorRetriever` ship as dependency-free defaults.

  `@halo-sdk/memory` — `MemoryStore` keeps long-term facts in a single cache segment before the volatile tail; `remember()` is append-only (cache stays warm), `forget()`/`clear()` rebuild the block as a deliberate, attributable miss.

  core: `HaloAgent.setContextSegments()` is now public.

## 1.0.2

### Patch Changes

- ## @halo-sdk/core

  ### Fixed
  - **`stream.text` / `stream.usage` now resolve without calling `to*()` methods.** Previously, accessing `.text` or `.usage` on a `StreamTextResult` without also calling `toAsyncIterable()` / `toDataStream()` / `toReadableStream()` would hang forever. The promises now auto-resolve via lazy drain on first access.
  - **Streaming tool-call loop now accumulates cache stats.** `_streamWithToolLoop` was missing the `this._stats.caching` update that `_callModel` already had. Cache hit/miss tokens and estimated savings are now tracked correctly for `streamText()` calls.

  ### Added
  - **`ModelCapabilities.structuredOutput`** — optional boolean (defaults to `false` when absent). Adapters can declare whether their model supports `response_format` (structured JSON output). `generateObject()` checks this flag and throws a clear error when unstructured, instead of letting the provider return a cryptic 400.

  ## @halo-sdk/adapters

  ### Changed
  - **DeepSeekAdapter** now declares `structuredOutput: false` in its capabilities, matching the current DeepSeek API limitation.

## 1.0.1

### Patch Changes

- Switch build system from tsc to tsup with ESM+CJS dual format. Add clean and publint scripts. No API changes.

## 1.0.0

### Major Changes

- first version for halo ai sdk
