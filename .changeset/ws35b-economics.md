---
"@halo-sdk/core": minor
"@halo-sdk/adapters": patch
---

WS3.5b: cache economics net of the write premium. `Usage.caching.writeTokens` and `PricingInfo.cacheWritePricePer1k` are added; `SessionStats.caching.totalCacheWriteTokens` is tracked and `estimatedSavingsUsd` is now **net** — gross read savings minus the cache-write premium, so it can go negative below the break-even reuse count instead of over-reporting. The Anthropic adapter populates `writeTokens` from `cache_creation_input_tokens` and declares a 1.25× write price; implicit providers leave writes free (gross == net).
