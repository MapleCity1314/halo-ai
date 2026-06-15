import { describe, it, expect, afterEach } from "vitest";
import { estimateTokens, setTokenCounter } from "@halo-sdk/core";
import { ApproxTokenizer, installTokenizer, resetTokenizer } from "../src/index.js";

describe("ApproxTokenizer", () => {
  const t = new ApproxTokenizer();

  it("returns 0 for empty text", () => {
    expect(t.count("")).toBe(0);
  });

  it("counts a simple sentence at >=1 token per word", () => {
    const n = t.count("the quick brown fox");
    expect(n).toBeGreaterThanOrEqual(4);
    expect(n).toBeLessThanOrEqual(8);
  });

  it("charges punctuation as individual tokens", () => {
    // "a" (1) + "," (1) + "b" (1) + "!" (1)
    expect(t.count("a,b!")).toBe(4);
  });

  it("does not count whitespace", () => {
    expect(t.count("a    b")).toBe(t.count("a b"));
  });

  it("splits long words into multiple tokens", () => {
    expect(t.count("supercalifragilisticexpialidocious")).toBeGreaterThan(5);
  });

  it("counts CJK characters individually", () => {
    expect(t.count("你好世界")).toBe(4);
  });
});

describe("installTokenizer / estimateTokens integration", () => {
  afterEach(() => resetTokenizer());

  it("estimateTokens uses the installed tokenizer", () => {
    const before = estimateTokens("a,b!c?");
    installTokenizer(new ApproxTokenizer());
    const after = estimateTokens("a,b!c?");
    // Heuristic chars/4 underestimates punctuation; ApproxTokenizer counts each.
    expect(after).toBeGreaterThan(before);
    expect(after).toBe(6);
  });

  it("installTokenizer returns the previous counter for restore", () => {
    const prev = installTokenizer(new ApproxTokenizer());
    expect(prev).toBeNull();
    const prev2 = installTokenizer(new ApproxTokenizer());
    expect(prev2).not.toBeNull();
  });

  it("resetTokenizer reverts to the heuristic", () => {
    installTokenizer(new ApproxTokenizer());
    resetTokenizer();
    // chars/4 heuristic: "aaaa" → 1
    expect(estimateTokens("aaaa")).toBe(1);
  });

  it("counts tokens for content parts via the installed tokenizer", () => {
    installTokenizer(new ApproxTokenizer());
    const n = estimateTokens([
      { type: "text", text: "hello" },
      { type: "image", image: { kind: "url", url: "x" }, tokens: 500 },
    ]);
    expect(n).toBe(new ApproxTokenizer().count("hello") + 500);
  });

  it("setTokenCounter can be used directly with a custom counter", () => {
    setTokenCounter({ countText: () => 99 });
    expect(estimateTokens("anything")).toBe(99);
    resetTokenizer();
  });
});
