# @halo-sdk/adapters

## 3.0.0

### Patch Changes

- Fix streamed token usage being lost. The DeepSeek and OpenAI-compatible adapters emitted a second, zero-usage `done` chunk on the trailing `[DONE]` frame, clobbering the real `prompt_tokens`/cache-hit counts for any consumer that reads usage from the stream (cache stats, cost accounting, benchmarks). The trailing frame is now suppressed once a real usage frame has been emitted.
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @halo-sdk/core@1.2.0

## 2.0.0

### Minor Changes

- a3e4e85: Add multi-provider adapters: `OpenAIAdapter`, `AnthropicAdapter`, `GeminiAdapter`, and a generic `OpenAICompatibleAdapter` — alongside the existing `DeepSeekAdapter` (unchanged, reference implementation).

  All adapters are cache-aware and report prefix-cache usage in Halo's unified hit/miss model:
  - **OpenAI** (implicit caching via `prompt_tokens_details.cached_tokens`) — tool use, streaming, structured output, vision.
  - **Anthropic** (explicit caching) — first real consumer of `allocateBreakpoints`; places ≤4 `cache_control` breakpoints most-stable-first (tools → system → in-history RAG/memory/milestone anchors), and maps `cache_read`/`cache_creation` counters onto hit/miss (writes count as misses that pay the write premium).
  - **Gemini** (implicit caching via `usageMetadata.cachedContentTokenCount`) — native `generateContent` API, `functionCall`/`functionResponse` tool mapping, vision, structured output.
  - **OpenAICompatible** — configurable base for any OpenAI Chat Completions endpoint (gateways, vLLM, Ollama); also recognizes DeepSeek-style cache usage fields.

  Content-parts (text/image) are translated to each provider's native multimodal shape; plain-string content passes through byte-identically.

- b89a4dd: WS5: reasoning / thinking content. Adds `reasoning-delta` / `reasoning-done` stream chunks, `Usage.reasoningTokens`, and optional `reasoning` on the adapter `chat()` return and `TurnResult`. The session persists reasoning as a leading `reasoning` content part on the assistant message so providers that require echoing thinking back (Anthropic extended thinking) get it automatically; plain-text turns stay byte-identical strings. The Anthropic adapter gains a `thinking: { budgetTokens }` option, parses/streams thinking blocks (incl. signature), and echoes persisted reasoning back as `thinking` blocks.

### Patch Changes

- 205e9f1: WS3.5b: cache economics net of the write premium. `Usage.caching.writeTokens` and `PricingInfo.cacheWritePricePer1k` are added; `SessionStats.caching.totalCacheWriteTokens` is tracked and `estimatedSavingsUsd` is now **net** — gross read savings minus the cache-write premium, so it can go negative below the break-even reuse count instead of over-reporting. The Anthropic adapter populates `writeTokens` from `cache_creation_input_tokens` and declares a 1.25× write price; implicit providers leave writes free (gross == net).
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

- Updated dependencies
  - @halo-sdk/core@1.0.2

## 1.0.1

### Patch Changes

- Switch build system from tsc to tsup with ESM+CJS dual format. Add clean and publint scripts. No API changes.
- Updated dependencies
  - @halo-sdk/core@1.0.1

## 1.0.0

### Major Changes

- first version for halo ai sdk

### Patch Changes

- Updated dependencies
  - @halo-sdk/core@1.0.0
