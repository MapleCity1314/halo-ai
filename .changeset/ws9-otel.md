---
"@halo-sdk/otel": minor
---

WS9: observability & resilience decorators. New `@halo-sdk/otel` package. `withTelemetry(adapter, { onSpan })` times each `chat`/`stream` call and emits a `GenAISpan` shaped after the OpenTelemetry GenAI semantic conventions (`gen_ai.system`, `gen_ai.request.model`, `gen_ai.usage.*`, plus `halo.cache.*`) — dependency-free, you bridge spans to any exporter. `withRetry(adapter, { maxRetries, baseDelayMs, isRetryable })` adds exponential-backoff retries on transient errors (retrying `stream` only before the first chunk to avoid duplicate output). Both are composable `ModelAdapter` wrappers that stack with `@halo-sdk/gateway`.
