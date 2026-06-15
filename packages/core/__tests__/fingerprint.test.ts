import { describe, it, expect } from "vitest";
import { StablePrefix } from "../src/prefix.js";
import { stableStringify, type ToolSpec } from "../src/index.js";
import { HaloAgentImpl } from "../src/session-impl.js";
import { StableContext } from "../src/cache-segment.js";
import { MockAdapter, defaultUsage } from "./mock-adapter.js";

const toolA: ToolSpec = {
  type: "function",
  function: {
    name: "alpha",
    description: "a",
    parameters: { type: "object", properties: { x: { type: "string" } } },
  },
};
const toolB: ToolSpec = {
  type: "function",
  function: { name: "beta", description: "b", parameters: { type: "object" } },
};

describe("stableStringify", () => {
  it("sorts object keys at every depth", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });
  it("preserves array order", () => {
    expect(stableStringify([3, 1, 2])).toBe("[3,1,2]");
  });
});

describe("WS3.5e fingerprint determinism", () => {
  it("is invariant to tool declaration order", () => {
    const p1 = new StablePrefix({ system: "s", tools: [toolA, toolB] });
    const p2 = new StablePrefix({ system: "s", tools: [toolB, toolA] });
    expect(p1.fingerprint).toBe(p2.fingerprint);
  });

  it("is invariant to JSON-Schema key order in tool parameters", () => {
    const reordered: ToolSpec = {
      type: "function",
      function: {
        // same shape, keys in different order
        parameters: { properties: { x: { type: "string" } }, type: "object" },
        description: "a",
        name: "alpha",
      },
    };
    const p1 = new StablePrefix({ system: "s", tools: [toolA] });
    const p2 = new StablePrefix({ system: "s", tools: [reordered] });
    expect(p1.fingerprint).toBe(p2.fingerprint);
  });

  it("still changes when the system prompt changes", () => {
    const p1 = new StablePrefix({ system: "s1", tools: [] });
    const p2 = new StablePrefix({ system: "s2", tools: [] });
    expect(p1.fingerprint).not.toBe(p2.fingerprint);
  });
});

describe("WS3.5e per-segment telemetry", () => {
  it("counts assembles and flags a segment that changes every turn", async () => {
    const adapter = new MockAdapter();
    adapter.chatFn = async () => ({ content: "ok", toolCalls: [], usage: defaultUsage });
    const agent = new HaloAgentImpl({ adapter, system: "sys" });

    // A "dead" RAG segment whose content changes every turn.
    let n = 0;
    const refresh = () =>
      agent.setContextSegments([
        new StableContext({
          id: "rag",
          kind: "rag",
          messages: [{ role: "user", content: `docs-${n}` }],
        }),
      ]);

    refresh();
    await agent.send("1");
    n++;
    refresh();
    await agent.send("2");
    n++;
    refresh();
    await agent.send("3");

    const tel = agent.segmentTelemetry();
    const rag = tel.find((t) => t.id === "rag")!;
    expect(rag.assembles).toBe(3);
    // Changed on turns 2 and 3 (turn 1 is the cold baseline).
    expect(rag.invalidations).toBeGreaterThanOrEqual(2);

    const prefix = tel.find((t) => t.id === "stable-prefix")!;
    expect(prefix.assembles).toBe(3);
    expect(prefix.invalidations).toBe(0);
  });
});
