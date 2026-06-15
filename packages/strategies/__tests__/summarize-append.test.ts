import { describe, it, expect } from "vitest";
import { SummarizeAppendStrategy } from "../src/index.js";
import type { ChatMessage } from "@halo-sdk/core";

function userMsg(text: string): ChatMessage {
  return { role: "user", content: text };
}

/** ~N tokens ≈ N*4 chars under the chars/4 heuristic. */
function bigMsg(tokens: number): ChatMessage {
  return { role: "assistant", content: "x".repeat(tokens * 4) };
}

describe("SummarizeAppendStrategy", () => {
  it("passes history through unmodified when under budget", () => {
    const s = new SummarizeAppendStrategy({ maxTokens: 1000 });
    const history = [userMsg("hi"), userMsg("there")];
    const out = s.prepare([], history, 128_000);
    expect(out.modified).toBe(false);
    expect(out.droppedCount).toBe(0);
    expect(out.history).toEqual(history);
  });

  it("folds the oldest messages into a stable summary at the front", () => {
    const s = new SummarizeAppendStrategy({ maxTokens: 100 });
    const history = [bigMsg(60), bigMsg(60), userMsg("recent question")];
    const out = s.prepare([], history, 128_000);

    expect(out.modified).toBe(true);
    expect(out.droppedCount).toBeGreaterThanOrEqual(1);
    // First message is the synthesized summary; the recent tail is preserved.
    expect(out.history[0]!.content).toContain("[Earlier conversation summarized]");
    expect(out.history.at(-1)!.content).toBe("recent question");
  });

  it("keeps the summary stable across turns when no new fold is needed", () => {
    const s = new SummarizeAppendStrategy({ maxTokens: 100 });
    const base = [bigMsg(40), bigMsg(40), userMsg("q1")];
    const first = s.prepare([], base, 128_000);
    const summaryAfterFirst = first.history[0]!.content;

    // Next turn: history grew by one small message; budget still allows the tail.
    const grown = [...base, userMsg("a1"), userMsg("q2")];
    const second = s.prepare([], grown, 128_000);

    // Summary text unchanged (cache-preserving); only the tail grew.
    expect(second.history[0]!.content).toBe(summaryAfterFirst);
    expect(second.history.at(-1)!.content).toBe("q2");
  });

  it("uses a custom summarizer when provided", () => {
    const s = new SummarizeAppendStrategy({
      maxTokens: 100,
      summarize: () => "CUSTOM",
    });
    const out = s.prepare([], [bigMsg(60), bigMsg(60), userMsg("q")], 128_000);
    expect(out.summary).toContain("CUSTOM");
  });
});
