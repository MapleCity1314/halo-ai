---
"@halo-sdk/core": patch
---

`discoverSkills()` now parses YAML **block-scalar** frontmatter — folded (`description: >`) and literal (`description: |`) — not just inline values. Many community skills from the `npx skills` ecosystem write multi-line folded descriptions; previously their `description` was read as just `>`, corrupting the cached prefix text. Inline quoted/plain values are unchanged.
