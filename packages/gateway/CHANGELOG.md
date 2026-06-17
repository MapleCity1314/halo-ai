# @halo-sdk/gateway

## 2.0.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @halo-sdk/core@1.2.0

## 1.0.0

### Minor Changes

- 87b3a6c: WS-GW: cache-aware AI gateway. New `@halo-sdk/gateway` package. `GatewayAdapter` is a `ModelAdapter` fronting a pool of providers with **sticky routing** (requests stay on the last provider that succeeded, keeping its prefix cache warm — not round-robin) and **fallback chains** (try the rest in order on error, for both `chat` and `stream`). Every routing decision emits a `route` event onto the S5 spine via `onEvent`. Includes a reserved `middleware` extension seam (documented as the integration point for a forthcoming maintainer-defined capability that must emit onto S5). Composes with the `@halo-sdk/otel` adapter decorators.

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
