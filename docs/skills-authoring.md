# Authoring cache-friendly Agent Skills

Halo Skills follow the [agentskills.io](https://agentskills.io) spec: a directory with a `SKILL.md` whose YAML frontmatter declares `name` and `description`, and a body loaded on demand via the auto-registered `loadSkill` tool.

Because Halo is cache-first, skill authoring has one rule that matters more than any other:

> **A skill's `name` and `description` are injected into the system prompt — the cached prefix. The body is not.**

## 1. Keep frontmatter stable

The `name`/`description` of every discovered skill are concatenated into the system prompt, so they are part of the fingerprinted, cached prefix. Anything volatile there busts the cache for **every** turn of **every** agent that lists the skill.

❌ Don't:

```yaml
description: "Generate the report (run at 2026-06-15T09:00, user a@b.com)"
```

✅ Do — keep it timeless; inject runtime data as a user/context message:

```yaml
description: "Generate a sales report for a given period."
```

Lint your skills in CI with the Cache Advisor:

```ts
import { analyzeSkill } from "@halo-sdk/core";

for (const skill of skills) {
  const advice = analyzeSkill(skill);
  if (advice.some((a) => a.severity === "error")) throw new Error("cache-hostile skill");
}
```

The skill **body** (what `loadSkill` returns) is loaded into the volatile, discardable history — put runtime-specific detail and long instructions there, not in the description.

## 2. New frontmatter fields

```yaml
---
name: invoice-approver
description: Review and approve a vendor invoice.
modalities: vision, file # capabilities this skill needs of the model
requires_approval: true # actions should pass through the HITL gate
---
```

- `modalities` (`vision` | `audio` | `file`, comma-separated) — declares what the skill needs. The engine can refuse to load a skill the active adapter can't satisfy (`adapter.capabilities.vision`, …).
- `requires_approval: true` — pair with the WS-HITL `approveToolCall` gate so the skill's dangerous actions require a human decision.

## 3. Leverage the rest of the runtime

- **Memory / RAG** — a skill that needs durable facts or retrieved context should attach a `MemoryStore` / `CacheAwareRag` segment via `agent.setContextSegments([...])` rather than dumping everything into its body. Both keep the prefix cache warm (append-only / sticky).
- **Multimodal** — declare `modalities` and use content parts (`{ type: "image", ... }`); the adapter translates them per provider.
- **Durable / long loops** — a long-running skill should checkpoint via `agent.snapshot()` and tolerate tool failures with `generateText(..., { errorPolicy: "skip" })`.

## 4. Shipped Halo Skills

The skills bundled with Halo follow the conventions above: stable descriptions, explicit `modalities`, and `requires_approval` on anything that writes or executes. When updating them, re-run `analyzeSkill` and keep the cached prefix clean.
