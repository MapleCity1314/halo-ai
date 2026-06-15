---
"@halo-sdk/strategies": minor
"@halo-sdk/core": minor
---

WS3.5a: cache-preserving context management. New `SummarizeAppendStrategy` folds the oldest messages into a single stable summary kept at the front of history and lets the recent tail grow append-only — so the assembled prefix stays byte-stable between folds and the provider cache stays warm, instead of being silently busted by mid-history truncation. The summary only grows (never re-summarized from scratch). Core's `CacheMissReason` gains a `truncation-induced` type, and the session now emits a `cache:miss` with that reason whenever a context strategy edits history, making the cost of truncation visible.
