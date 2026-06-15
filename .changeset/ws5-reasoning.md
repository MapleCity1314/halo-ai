---
"@halo-sdk/core": minor
"@halo-sdk/adapters": minor
---

WS5: reasoning / thinking content. Adds `reasoning-delta` / `reasoning-done` stream chunks, `Usage.reasoningTokens`, and optional `reasoning` on the adapter `chat()` return and `TurnResult`. The session persists reasoning as a leading `reasoning` content part on the assistant message so providers that require echoing thinking back (Anthropic extended thinking) get it automatically; plain-text turns stay byte-identical strings. The Anthropic adapter gains a `thinking: { budgetTokens }` option, parses/streams thinking blocks (incl. signature), and echoes persisted reasoning back as `thinking` blocks.
