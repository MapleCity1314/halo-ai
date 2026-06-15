---
"@halo-sdk/gateway": minor
---

WS-GW: cache-aware AI gateway. New `@halo-sdk/gateway` package. `GatewayAdapter` is a `ModelAdapter` fronting a pool of providers with **sticky routing** (requests stay on the last provider that succeeded, keeping its prefix cache warm — not round-robin) and **fallback chains** (try the rest in order on error, for both `chat` and `stream`). Every routing decision emits a `route` event onto the S5 spine via `onEvent`. Includes a reserved `middleware` extension seam (documented as the integration point for a forthcoming maintainer-defined capability that must emit onto S5). Composes with the `@halo-sdk/otel` adapter decorators.
