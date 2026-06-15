---
"@halo-sdk/core": minor
---

WS3.5e: fingerprint determinism + per-segment telemetry. New `stableStringify` canonicalizes object keys at every depth; `StablePrefix` fingerprints now sort tools by name and canonicalize JSON-Schema key order, so incidental reordering no longer registers as a spurious cache miss. New `SegmentTelemetry` + `HaloAgent.segmentTelemetry()` report per-cache-segment `assembles` vs `invalidations`, surfacing "dead" RAG/memory blocks that bust the cache every turn without earning reuse.
