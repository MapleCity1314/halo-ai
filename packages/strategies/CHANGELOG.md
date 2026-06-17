# @halo-sdk/strategies

## 3.0.0

### Minor Changes

- Tool-call repair now runs in the **streaming** tool loop, not just the non-streaming path, and gains **scavenging**: a tool call the model leaked into its text or reasoning channel (instead of emitting it natively) is recovered and executed. The `RepairStrategy.repair()` signature gains an optional `reasoningContent` argument (backward-compatible), and `BasicRepair` implements scavenging — from reasoning always, and from the text channel only when no structured tool call was emitted, to avoid mistaking an illustrative JSON snippet for a real call.

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @halo-sdk/core@1.2.0

## 2.0.0

### Minor Changes

- 293a22a: WS3.5a: cache-preserving context management. New `SummarizeAppendStrategy` folds the oldest messages into a single stable summary kept at the front of history and lets the recent tail grow append-only — so the assembled prefix stays byte-stable between folds and the provider cache stays warm, instead of being silently busted by mid-history truncation. The summary only grows (never re-summarized from scratch). Core's `CacheMissReason` gains a `truncation-induced` type, and the session now emits a `cache:miss` with that reason whenever a context strategy edits history, making the cost of truncation visible.
- 7c258d7: WS8: computer-use context strategy. New `ComputerUseStrategy` keeps the system + tools prefix untouched (so it stays cached) while trimming the screenshot pile a computer-use loop accumulates: the last N screenshots stay as full images, older ones are replaced with a cheap text stub and their message marked `discardable`. Text content is preserved; image-free messages are untouched.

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
