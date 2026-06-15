---
"@halo-sdk/core": minor
---

WS-LOOP: durable & fault-tolerant loop. `generateText()` gains a per-step error policy — `skip` (default; a throwing tool is recorded as an error result and the loop continues, 报错不中断) or `abort` (re-throw) — plus `maxToolRetries` for transient failures. The loop emits `loop:step`, `tool:error`, and `loop:error` events. New `HaloAgent.snapshot()` / `restore()` capture a JSON-serializable checkpoint (conversation log + cumulative stats + prefix fingerprint); on restore, a mismatched prefix fingerprint emits a cold-start `cache:miss` so the resume cost is visible, and a `loop:resumed` event fires.
