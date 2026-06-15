---
"@halo-sdk/core": minor
---

WS3.5d: adaptive keep-alive + shared prefix. `keepAlive()` is now adaptive — it skips the ping when a real turn happened within the interval (that turn already kept the cache warm) and requests only `max_tokens: 1`, so idle warming costs a single output token instead of a full billed generation. Accepts an options object (`{ intervalMs, skipIfActiveWithinMs }`) alongside the legacy number form. New `SharedPrefixKeepAlive` runs one cluster-wide warming timer for a prefix shared by many sessions (ref-counted acquire/release) instead of N independent timers.
