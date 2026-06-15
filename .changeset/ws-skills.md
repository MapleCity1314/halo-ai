---
"@halo-sdk/core": minor
---

WS-SKILLS: cache-friendly skill authoring. `SkillMetadata` gains optional `modalities` (`vision`/`audio`/`file`) and `requiresApproval`, parsed from `SKILL.md` frontmatter (`modalities:`, `requires_approval:`) by `discoverSkills` — so the engine can gate a skill on adapter capabilities and route dangerous skills through the WS-HITL approval gate. New `analyzeSkill()` lints a skill's name/description (which enter the cached prefix) for cache anti-patterns, for CI use. Adds an authoring guide (`docs/skills-authoring.md`): keep frontmatter stable (it's cached), put runtime detail in the on-demand body, and leverage memory/RAG/multimodal/durable-loop.
