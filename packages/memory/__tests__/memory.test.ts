import { describe, it, expect } from "vitest";
import { MemoryStore } from "../src/index.js";

describe("MemoryStore", () => {
  it("remembers facts append-only (prefix preserved)", () => {
    const m = new MemoryStore();
    m.remember("likes TypeScript");
    const fpAfterFirst = m.segment.toMessages().length;
    m.remember("in UTC+8");

    const msgs = m.segment.toMessages();
    expect(msgs).toHaveLength(2);
    expect(fpAfterFirst).toBe(1);
    // First message unchanged by the second append → cache-preserving.
    expect(msgs[0]!.content).toBe("- likes TypeScript");
    expect(msgs[1]!.content).toBe("- in UTC+8");
  });

  it("recall returns the raw facts", () => {
    const m = new MemoryStore();
    m.remember("a");
    m.remember("b");
    expect(m.recall()).toEqual(["a", "b"]);
  });

  it("forget removes by id and rebuilds", () => {
    const m = new MemoryStore();
    const e1 = m.remember("first");
    m.remember("second");
    expect(m.forget(e1.id)).toBe(true);
    expect(m.recall()).toEqual(["second"]);
    expect(m.forget("nonexistent")).toBe(false);
  });

  it("clear empties the segment", () => {
    const m = new MemoryStore();
    m.remember("x");
    m.clear();
    expect(m.recall()).toEqual([]);
    expect(m.segment.toMessages()).toHaveLength(0);
  });

  it("exposes a memory-kind segment and supports custom format/role", () => {
    const m = new MemoryStore({
      format: (e) => `MEM:${e.text}`,
      role: "system",
      entries: [{ id: "seed", text: "seeded" }],
    });
    expect(m.segment.kind).toBe("memory");
    const msg = m.segment.toMessages()[0]!;
    expect(msg.content).toBe("MEM:seeded");
    expect(msg.role).toBe("system");
  });

  it("appending changes the fingerprint (so miss attribution can fire)", () => {
    const m = new MemoryStore();
    const fp0 = m.segment.fingerprint;
    m.remember("new fact");
    expect(m.segment.fingerprint).not.toBe(fp0);
  });
});
