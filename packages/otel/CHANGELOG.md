# @halo-sdk/otel

## 2.0.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @halo-sdk/core@1.2.0

## 1.0.0

### Minor Changes

- 97244f3: WS9: observability & resilience decorators. New `@halo-sdk/otel` package. `withTelemetry(adapter, { onSpan })` times each `chat`/`stream` call and emits a `GenAISpan` shaped after the OpenTelemetry GenAI semantic conventions (`gen_ai.system`, `gen_ai.request.model`, `gen_ai.usage.*`, plus `halo.cache.*`) — dependency-free, you bridge spans to any exporter. `withRetry(adapter, { maxRetries, baseDelayMs, isRetryable })` adds exponential-backoff retries on transient errors (retrying `stream` only before the first chunk to avoid duplicate output). Both are composable `ModelAdapter` wrappers that stack with `@halo-sdk/gateway`.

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
