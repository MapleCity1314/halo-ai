# @halo-sdk/rag

## 2.0.0

### Minor Changes

- Make RAG runnable out of the box. Add `HashEmbedder` (a dependency-free, deterministic signed-feature-hashing embedder for demos/tests/small corpora) and `OpenAICompatibleEmbedder` (calls any OpenAI-compatible `/embeddings` endpoint). Combined with the existing `MemoryVectorStore` and `VectorRetriever`, you can now build an end-to-end `CacheAwareRag` pipeline with no external services, while the `Embedder`/`VectorStore` seams remain open for production backends.

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @halo-sdk/core@1.2.0

## 1.0.0

### Minor Changes

- 4671012: WS7: cache-aware RAG + memory. Two new packages build on `StableContext` segments and the new public `HaloAgent.setContextSegments()`.

  `@halo-sdk/rag` — `CacheAwareRag` turns a `Retriever` into a reusable cache segment with two cache-preserving policies: **sticky retrieval** (near-duplicate consecutive queries skip re-retrieval, leaving the segment and downstream cache untouched) and **append-only growth** (a result set that extends the previous one appends rather than rebuilds, keeping the cached prefix valid). `Embedder`/`VectorStore`/`Retriever` are seams; `MemoryVectorStore` (cosine) + `VectorRetriever` ship as dependency-free defaults.

  `@halo-sdk/memory` — `MemoryStore` keeps long-term facts in a single cache segment before the volatile tail; `remember()` is append-only (cache stays warm), `forget()`/`clear()` rebuild the block as a deliberate, attributable miss.

  core: `HaloAgent.setContextSegments()` is now public.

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
