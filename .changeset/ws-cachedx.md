---
"@halo-sdk/core": minor
---

WS-CACHEDX: cache developer experience. New `analyzePrefix()` Cache Advisor statically scans the assembled prefix (system + few-shots) and tool descriptions/schemas for cache anti-patterns — timestamps, UUIDs, emails, session/request ids, long numeric ids that silently bust the prefix cache — returning actionable advice. New `HaloAgent.inspect()` is a dry-run (no model call) that returns the assembled prefix/history, cache anchors, the breakpoint allocation, an estimated cached-prefix token count, and the advisor findings. New `CacheProfiler` subscribes to the event stream and reports a live hit rate, token split, estimated spend, and an A–F cacheability grade.
