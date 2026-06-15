---
"@halo-sdk/core": minor
---

WS-HITL: human-in-the-loop. `generateText()` gains an `approveToolCall` gate called before each tool runs, returning `approve`, `deny` (records the reason as the tool result and continues), or `edit` (substitute the tool arguments). Emits `hitl:pending` / `hitl:resolved` events. Cache-safe by construction — the approval pause makes no model call, so the prefix cache stays warm.
