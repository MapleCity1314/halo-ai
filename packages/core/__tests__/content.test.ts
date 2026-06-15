import { describe, it, expect } from "vitest";
import { textOf, partsOf, estimateTokens } from "../src/content.js";
import type { ContentPart } from "../src/types.js";

describe("textOf", () => {
  it("returns a plain string unchanged", () => {
    expect(textOf("hello")).toBe("hello");
    expect(textOf("")).toBe("");
  });

  it("concatenates text and reasoning parts, ignoring images", () => {
    const parts: ContentPart[] = [
      { type: "text", text: "Hello " },
      { type: "reasoning", text: "(thinking) " },
      { type: "image", image: { kind: "url", url: "https://x/y.png" } },
      { type: "text", text: "world" },
    ];
    expect(textOf(parts)).toBe("Hello (thinking) world");
  });

  it("flattens nested tool_result output recursively", () => {
    const parts: ContentPart[] = [
      {
        type: "tool_result",
        toolCallId: "c1",
        output: [{ type: "text", text: "result" }],
      },
    ];
    expect(textOf(parts)).toBe("result");
  });
});

describe("partsOf", () => {
  it("wraps a non-empty string in a single text part", () => {
    expect(partsOf("hi")).toEqual([{ type: "text", text: "hi" }]);
  });

  it("returns an empty array for an empty string", () => {
    expect(partsOf("")).toEqual([]);
  });

  it("returns an existing parts array unchanged", () => {
    const parts: ContentPart[] = [{ type: "text", text: "a" }];
    expect(partsOf(parts)).toBe(parts);
  });
});

describe("estimateTokens", () => {
  it("estimates text at ~chars/4 (rounded up)", () => {
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
    expect(estimateTokens("")).toBe(0);
  });

  it("tile-costs images with a default when no token count is declared", () => {
    const parts: ContentPart[] = [{ type: "image", image: { kind: "url", url: "x" } }];
    expect(estimateTokens(parts)).toBe(1_000);
  });

  it("honors a declared image token count", () => {
    const parts: ContentPart[] = [{ type: "image", image: { kind: "url", url: "x" }, tokens: 250 }];
    expect(estimateTokens(parts)).toBe(250);
  });

  it("sums mixed parts including nested tool results", () => {
    const parts: ContentPart[] = [
      { type: "text", text: "abcd" }, // 1
      { type: "image", image: { kind: "url", url: "x" }, tokens: 100 }, // 100
      { type: "tool_result", toolCallId: "c", output: [{ type: "text", text: "efgh" }] }, // 1
    ];
    expect(estimateTokens(parts)).toBe(102);
  });
});
