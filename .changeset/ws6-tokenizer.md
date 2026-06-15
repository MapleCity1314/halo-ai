---
"@halo-sdk/tokenizer": minor
"@halo-sdk/core": minor
---

WS6: real tokenizer. New `@halo-sdk/tokenizer` package provides a pluggable `Tokenizer` interface, a dependency-free `ApproxTokenizer` (BPE approximation that costs punctuation/digits/CJK realistically), and a lazy `createGptTokenizer()` backed by the optional `gpt-tokenizer` peer dep. `installTokenizer()` wires it into core. Core's `estimateTokens` is now pluggable via the new `setTokenCounter` / `TokenCounter` export, falling back to the `chars / 4` heuristic when none is installed.
