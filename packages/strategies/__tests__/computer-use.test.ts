import { describe, it, expect } from "vitest";
import { ComputerUseStrategy } from "../src/computer-use.js";
import type { ChatMessage } from "@halo-sdk/core";

function shot(n: number): ChatMessage {
  return {
    role: "user",
    content: [
      { type: "text", text: `step ${n}` },
      { type: "image", image: { kind: "base64", data: `img${n}` } },
    ],
  };
}

describe("ComputerUseStrategy", () => {
  it("is a no-op when image count is within the keep window", () => {
    const s = new ComputerUseStrategy({ keepLastImages: 3 });
    const history = [shot(1), shot(2)];
    const r = s.prepare([], history, 100_000);
    expect(r.modified).toBe(false);
    expect(r.history).toBe(history);
  });

  it("stubs older screenshots and keeps the last N as images", () => {
    const s = new ComputerUseStrategy({ keepLastImages: 2 });
    const history = [shot(1), shot(2), shot(3), shot(4)];
    const r = s.prepare([], history, 100_000);

    expect(r.modified).toBe(true);
    expect(r.droppedCount).toBe(2); // shots 1 and 2 stubbed

    // shots 1,2 → text stub, marked discardable
    for (const i of [0, 1]) {
      const parts = r.history[i]!.content as { type: string }[];
      expect(parts.some((p) => p.type === "image")).toBe(false);
      expect(parts.some((p) => p.type === "text")).toBe(true);
      expect(r.history[i]!.discardable).toBe(true);
    }
    // shots 3,4 kept intact with images
    for (const i of [2, 3]) {
      const parts = r.history[i]!.content as { type: string }[];
      expect(parts.some((p) => p.type === "image")).toBe(true);
    }
  });

  it("preserves text content when stubbing images", () => {
    const s = new ComputerUseStrategy({ keepLastImages: 1 });
    const r = s.prepare([], [shot(1), shot(2)], 100_000);
    const parts = r.history[0]!.content as { type: string; text?: string }[];
    expect(parts.find((p) => p.type === "text" && p.text === "step 1")).toBeDefined();
  });

  it("leaves image-free messages untouched", () => {
    const s = new ComputerUseStrategy({ keepLastImages: 1 });
    const plain: ChatMessage = { role: "assistant", content: "thinking" };
    const r = s.prepare([], [shot(1), plain, shot(2), shot(3)], 100_000);
    expect(r.history[1]).toBe(plain);
  });

  it("uses a custom stub formatter", () => {
    const s = new ComputerUseStrategy({ keepLastImages: 1, stub: () => "GONE" });
    const r = s.prepare([], [shot(1), shot(2)], 100_000);
    const parts = r.history[0]!.content as { type: string; text?: string }[];
    expect(parts.some((p) => p.text === "GONE")).toBe(true);
  });
});
