# @halo-sdk/tokenizer

## 2.0.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @halo-sdk/core@1.2.0

## 1.0.0

### Minor Changes

- 1419d96: WS6: real tokenizer. New `@halo-sdk/tokenizer` package provides a pluggable `Tokenizer` interface, a dependency-free `ApproxTokenizer` (BPE approximation that costs punctuation/digits/CJK realistically), and a lazy `createGptTokenizer()` backed by the optional `gpt-tokenizer` peer dep. `installTokenizer()` wires it into core. Core's `estimateTokens` is now pluggable via the new `setTokenCounter` / `TokenCounter` export, falling back to the `chars / 4` heuristic when none is installed.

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
