import { describe, it, expect } from "vitest";
import { allocateBreakpoints } from "../src/breakpoint-allocator.js";
import type { CacheAnchorEntry, CachingProfile } from "../src/index.js";

const anchor = (
  messageIndex: number,
  kind: CacheAnchorEntry["anchor"]["kind"],
): CacheAnchorEntry => ({
  messageIndex,
  anchor: { id: `${kind}-${messageIndex}`, kind, fingerprint: `fp-${messageIndex}` },
});

/** Each message is worth 1000 tokens, so cumulative tokens up to index i = (i+1)*1000. */
const uniformTokens = (i: number): number => (i + 1) * 1000;

describe("allocateBreakpoints", () => {
  it("returns empty for implicit and none caching modes", () => {
    const anchors = [anchor(0, "system"), anchor(1, "tools")];
    for (const mode of ["implicit", "none"] as const) {
      const profile: CachingProfile = { mode };
      expect(allocateBreakpoints(anchors, profile, uniformTokens).size).toBe(0);
    }
  });

  it("keeps all eligible anchors when within the breakpoint budget", () => {
    const anchors = [anchor(0, "system"), anchor(1, "tools"), anchor(2, "rag")];
    const profile: CachingProfile = { mode: "explicit", maxBreakpoints: 4 };
    const result = allocateBreakpoints(anchors, profile, uniformTokens);
    expect([...result].sort((a, b) => a - b)).toEqual([0, 1, 2]);
  });

  it("drops sub-threshold anchors (coalesced under a downstream breakpoint)", () => {
    // minTokens = 2000 → index 0 (1000 cumulative) is below threshold and dropped.
    const anchors = [anchor(0, "rag"), anchor(1, "tools"), anchor(2, "system")];
    const profile: CachingProfile = {
      mode: "explicit",
      maxBreakpoints: 4,
      minTokensPerBreakpoint: 2000,
    };
    const result = allocateBreakpoints(anchors, profile, uniformTokens);
    expect(result.has(0)).toBe(false);
    expect(result.has(1)).toBe(true);
    expect(result.has(2)).toBe(true);
  });

  it("respects maxBreakpoints, ranking by kind priority", () => {
    // 4 anchors, budget 2 → keep the two highest-priority kinds: tools > system.
    const anchors = [
      anchor(0, "milestone"),
      anchor(1, "memory"),
      anchor(2, "system"),
      anchor(3, "tools"),
    ];
    const profile: CachingProfile = { mode: "explicit", maxBreakpoints: 2 };
    const result = allocateBreakpoints(anchors, profile, uniformTokens);
    expect(result.size).toBe(2);
    expect(result.has(3)).toBe(true); // tools (priority 5)
    expect(result.has(2)).toBe(true); // system (priority 4)
  });

  it("breaks priority ties toward the later index (caches more)", () => {
    const anchors = [anchor(0, "rag"), anchor(1, "rag"), anchor(2, "rag")];
    const profile: CachingProfile = { mode: "explicit", maxBreakpoints: 1 };
    const result = allocateBreakpoints(anchors, profile, uniformTokens);
    expect([...result]).toEqual([2]);
  });

  it("returns empty when maxBreakpoints is zero", () => {
    const anchors = [anchor(0, "system")];
    const profile: CachingProfile = { mode: "explicit", maxBreakpoints: 0 };
    expect(allocateBreakpoints(anchors, profile, uniformTokens).size).toBe(0);
  });
});
