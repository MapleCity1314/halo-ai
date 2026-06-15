---
"@halo-sdk/adapters": minor
---

Add multi-provider adapters: `OpenAIAdapter`, `AnthropicAdapter`, `GeminiAdapter`, and a generic `OpenAICompatibleAdapter` — alongside the existing `DeepSeekAdapter` (unchanged, reference implementation).

All adapters are cache-aware and report prefix-cache usage in Halo's unified hit/miss model:

- **OpenAI** (implicit caching via `prompt_tokens_details.cached_tokens`) — tool use, streaming, structured output, vision.
- **Anthropic** (explicit caching) — first real consumer of `allocateBreakpoints`; places ≤4 `cache_control` breakpoints most-stable-first (tools → system → in-history RAG/memory/milestone anchors), and maps `cache_read`/`cache_creation` counters onto hit/miss (writes count as misses that pay the write premium).
- **Gemini** (implicit caching via `usageMetadata.cachedContentTokenCount`) — native `generateContent` API, `functionCall`/`functionResponse` tool mapping, vision, structured output.
- **OpenAICompatible** — configurable base for any OpenAI Chat Completions endpoint (gateways, vLLM, Ollama); also recognizes DeepSeek-style cache usage fields.

Content-parts (text/image) are translated to each provider's native multimodal shape; plain-string content passes through byte-identically.
