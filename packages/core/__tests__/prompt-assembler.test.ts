import { describe, it, expect } from "vitest";
import { PromptAssembler } from "../src/prompt-assembler.js";
import { StableContext } from "../src/cache-segment.js";
import { StablePrefix } from "../src/prefix.js";
import type { ChatMessage } from "../src/types.js";

function prefix(system: string): StablePrefix {
  return new StablePrefix({ system, tools: [] });
}

describe("StableContext", () => {
  it("fingerprint is stable until messages change", () => {
    const ctx = new StableContext({
      id: "rag",
      kind: "rag",
      messages: [{ role: "user", content: "doc A" }],
    });
    const fp1 = ctx.fingerprint;
    expect(ctx.fingerprint).toBe(fp1);

    ctx.append([{ role: "user", content: "doc B" }]);
    expect(ctx.fingerprint).not.toBe(fp1);

    const fp2 = ctx.fingerprint;
    ctx.setMessages([{ role: "user", content: "doc C" }]);
    expect(ctx.fingerprint).not.toBe(fp2);
  });

  it("is an anchored-history segment", () => {
    const ctx = new StableContext({ id: "m", kind: "memory", messages: [] });
    expect(ctx.position).toBe("anchored-history");
  });
});

describe("PromptAssembler", () => {
  it("places context segments before the volatile tail with correct anchors", () => {
    const asm = new PromptAssembler();
    const rag = new StableContext({
      id: "rag",
      kind: "rag",
      messages: [{ role: "user", content: "retrieved doc" }],
    });
    const history: ChatMessage[] = [{ role: "user", content: "question" }];

    const result = asm.assemble({ prefixSegment: prefix("sys"), contextSegments: [rag], history });

    // prefix = [system]; history = [ragDoc, question]
    expect(result.prefix).toHaveLength(1);
    expect(result.history).toHaveLength(2);
    expect(result.history[0]!.content).toBe("retrieved doc");
    expect(result.history[1]!.content).toBe("question");

    // Anchors: prefix anchor at index 0, rag anchor at index 1 (prefix.length + 1 - 1).
    expect(result.cacheAnchors).toEqual([
      expect.objectContaining({
        messageIndex: 0,
        anchor: expect.objectContaining({ kind: "system" }),
      }),
      expect.objectContaining({
        messageIndex: 1,
        anchor: expect.objectContaining({ kind: "rag" }),
      }),
    ]);
  });

  it("does not alter prefix/history when there are no context segments", () => {
    const asm = new PromptAssembler();
    const history: ChatMessage[] = [{ role: "user", content: "hi" }];
    const result = asm.assemble({ prefixSegment: prefix("sys"), history });

    expect(result.prefix).toHaveLength(1);
    expect(result.history).toEqual(history);
    expect(result.cacheAnchors).toHaveLength(1); // prefix anchor only
    expect(result.invalidated).toEqual([]);
  });

  it("reports a segment as invalidated only after its fingerprint changes", () => {
    const asm = new PromptAssembler();
    const rag = new StableContext({
      id: "rag",
      kind: "rag",
      messages: [{ role: "user", content: "v1" }],
    });
    const p = prefix("sys");

    // First assemble: cold, nothing invalidated (no prior fingerprints).
    expect(
      asm.assemble({ prefixSegment: p, contextSegments: [rag], history: [] }).invalidated,
    ).toEqual([]);

    // Unchanged second assemble: still nothing.
    expect(
      asm.assemble({ prefixSegment: p, contextSegments: [rag], history: [] }).invalidated,
    ).toEqual([]);

    // Mutate rag → it (and only it) is reported invalidated.
    rag.setMessages([{ role: "user", content: "v2" }]);
    const result = asm.assemble({ prefixSegment: p, contextSegments: [rag], history: [] });
    expect(result.invalidated).toEqual([{ id: "rag", kind: "rag" }]);
  });

  it("skips empty segments but still tracks their fingerprint", () => {
    const asm = new PromptAssembler();
    const empty = new StableContext({ id: "mem", kind: "memory", messages: [] });
    const result = asm.assemble({
      prefixSegment: prefix("sys"),
      contextSegments: [empty],
      history: [],
    });
    // No anchor emitted for the empty segment (only the prefix anchor).
    expect(result.cacheAnchors).toHaveLength(1);
  });
});
