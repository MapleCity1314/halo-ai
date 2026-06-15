# @halo-sdk/adapters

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
