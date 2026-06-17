import { describe, it, expect } from "vitest";
import { healMessages } from "../src/heal.js";
import { HaloAgentImpl } from "../src/session-impl.js";
import type { ChatMessage, HaloEvent, AgentSnapshot } from "../src/index.js";
import { MockAdapter, defaultUsage } from "./mock-adapter.js";

const asst = (calls: { id: string; name: string }[]): ChatMessage => ({
  role: "assistant",
  content: "",
  tool_calls: calls.map((c) => ({
    id: c.id,
    type: "function",
    function: { name: c.name, arguments: "{}" },
  })),
});
const toolMsg = (id: string): ChatMessage => ({ role: "tool", tool_call_id: id, content: "ok" });

describe("healMessages", () => {
  it("leaves a well-formed log unchanged with zero repairs", () => {
    const msgs: ChatMessage[] = [
      { role: "user", content: "hi" },
      asst([{ id: "a", name: "f" }]),
      toolMsg("a"),
      { role: "assistant", content: "done" },
    ];
    const { healed, repairs } = healMessages(msgs);
    expect(repairs).toEqual([]);
    expect(healed).toEqual(msgs);
  });

  it("drops an orphan tool result with no matching call", () => {
    const msgs: ChatMessage[] = [
      { role: "user", content: "hi" },
      { role: "tool", tool_call_id: "ghost", content: "stray" },
      { role: "assistant", content: "done" },
    ];
    const { healed, repairs } = healMessages(msgs);
    expect(repairs).toEqual([{ kind: "drop-orphan-result", toolCallId: "ghost" }]);
    expect(healed.some((m) => m.role === "tool")).toBe(false);
  });

  it("fills a placeholder result for an orphan tool call", () => {
    const msgs: ChatMessage[] = [
      asst([{ id: "a", name: "f" }]),
      { role: "user", content: "next" }, // block closes with 'a' unsatisfied
    ];
    const { healed, repairs } = healMessages(msgs);
    expect(repairs).toEqual([{ kind: "fill-orphan-call", toolCallId: "a" }]);
    // Placeholder tool result inserted before the user message, after the asst.
    expect(healed[1]).toMatchObject({ role: "tool", tool_call_id: "a" });
    expect(healed[2]).toMatchObject({ role: "user" });
  });

  it("fills missing results at end-of-log", () => {
    const msgs: ChatMessage[] = [
      asst([
        { id: "a", name: "f" },
        { id: "b", name: "g" },
      ]),
      toolMsg("a"),
    ];
    const { healed, repairs } = healMessages(msgs);
    expect(repairs).toEqual([{ kind: "fill-orphan-call", toolCallId: "b" }]);
    expect(healed[healed.length - 1]).toMatchObject({ role: "tool", tool_call_id: "b" });
  });

  it("drops a duplicate result for an already-satisfied call", () => {
    const msgs: ChatMessage[] = [asst([{ id: "a", name: "f" }]), toolMsg("a"), toolMsg("a")];
    const { healed, repairs } = healMessages(msgs);
    expect(repairs).toEqual([{ kind: "drop-orphan-result", toolCallId: "a" }]);
    expect(healed.filter((m) => m.role === "tool")).toHaveLength(1);
  });

  it("handles multiple blocks independently", () => {
    const msgs: ChatMessage[] = [
      asst([{ id: "a", name: "f" }]),
      toolMsg("a"),
      { role: "assistant", content: "mid" },
      asst([{ id: "b", name: "g" }]),
      // 'b' unsatisfied at end
    ];
    const { repairs } = healMessages(msgs);
    expect(repairs).toEqual([{ kind: "fill-orphan-call", toolCallId: "b" }]);
  });
});

describe("restore() heals before resuming (WS-B2)", () => {
  it("repairs an orphan tool call from a mid-loop snapshot", async () => {
    const adapter = new MockAdapter();
    adapter.chatFn = () => Promise.resolve({ content: "ok", toolCalls: [], usage: defaultUsage });
    const agent = new HaloAgentImpl({ adapter, system: "sys" });

    const events: HaloEvent[] = [];
    agent.observe((e) => events.push(e));

    const snapshot: AgentSnapshot = {
      version: 1,
      messages: [
        { role: "user", content: "hi" },
        asst([{ id: "x", name: "f" }]), // no result — crash mid-loop
      ],
      prefixFingerprint: agent.snapshot().prefixFingerprint,
      stats: { turns: 1, totalPromptTokens: 0, totalCompletionTokens: 0 },
    };

    agent.restore(snapshot);
    expect(events.some((e) => e.type === "messages:healed")).toBe(true);

    const restored = agent.snapshot().messages;
    // The orphan call now has a placeholder result, so the next send is valid.
    expect(restored.some((m) => m.role === "tool" && m.tool_call_id === "x")).toBe(true);
    await expect(agent.generateText("continue")).resolves.toBeDefined();
  });
});
