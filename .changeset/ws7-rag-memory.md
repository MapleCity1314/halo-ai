---
"@halo-sdk/rag": minor
"@halo-sdk/memory": minor
"@halo-sdk/core": minor
---

WS7: cache-aware RAG + memory. Two new packages build on `StableContext` segments and the new public `HaloAgent.setContextSegments()`.

`@halo-sdk/rag` — `CacheAwareRag` turns a `Retriever` into a reusable cache segment with two cache-preserving policies: **sticky retrieval** (near-duplicate consecutive queries skip re-retrieval, leaving the segment and downstream cache untouched) and **append-only growth** (a result set that extends the previous one appends rather than rebuilds, keeping the cached prefix valid). `Embedder`/`VectorStore`/`Retriever` are seams; `MemoryVectorStore` (cosine) + `VectorRetriever` ship as dependency-free defaults.

`@halo-sdk/memory` — `MemoryStore` keeps long-term facts in a single cache segment before the volatile tail; `remember()` is append-only (cache stays warm), `forget()`/`clear()` rebuild the block as a deliberate, attributable miss.

core: `HaloAgent.setContextSegments()` is now public.
