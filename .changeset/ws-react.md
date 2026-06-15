---
"@halo-sdk/react": minor
---

WS-REACT: frontend hooks. New `@halo-sdk/react` package — lightweight, strongly-typed React hooks that fold the S5 `HaloEvent` stream into UI state: `useCacheStats`, `useCacheProfile` (with A–F grade), `useCost`, `useLoopState`, `useApprovals` (pending HITL tool calls), plus the generic `useHaloState`. Each takes a `Subscribe` function matching `HaloAgent.observe`. The underlying reducers are pure and exported, so the same stream can be folded server-side or in tests. React is a peer dependency.
