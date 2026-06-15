import { describe, it, expect } from "vitest";
import { HaloAgentImpl } from "../src/session-impl.js";
import type { ChatParams, HaloEvent, ToolApproval } from "../src/index.js";
import { MockAdapter, defaultUsage, sampleToolCall } from "./mock-adapter.js";

/** Adapter that requests one tool call, then finishes; captures the last history. */
function hitlAdapter(): { adapter: MockAdapter; lastHistory: () => ChatParams["history"] } {
  const adapter = new MockAdapter();
  let history: ChatParams["history"] = [];
  let turn = 0;
  adapter.chatFn = async (p) => {
    turn++;
    if (turn === 1) return { content: "", toolCalls: [sampleToolCall], usage: defaultUsage };
    history = p.history;
    return { content: "done", toolCalls: [], usage: defaultUsage };
  };
  return { adapter, lastHistory: () => history };
}

function agentWith(adapter: MockAdapter, execute: (args: Record<string, unknown>) => string) {
  return new HaloAgentImpl({
    adapter,
    system: "sys",
    tools: { get_weather: { description: "w", parameters: {}, execute } },
  });
}

describe("WS-HITL approval gate", () => {
  it("approve runs the tool normally", async () => {
    const { adapter } = hitlAdapter();
    let ran = false;
    const agent = agentWith(adapter, () => {
      ran = true;
      return "sunny";
    });
    const events: HaloEvent[] = [];
    agent.observe((e) => events.push(e));

    await agent.generateText("weather?", { approveToolCall: () => ({ action: "approve" }) });
    expect(ran).toBe(true);
    expect(events.some((e) => e.type === "hitl:pending")).toBe(true);
    expect(events.some((e) => e.type === "hitl:resolved" && e.decision === "approve")).toBe(true);
  });

  it("deny skips the tool and records the reason", async () => {
    const { adapter, lastHistory } = hitlAdapter();
    let ran = false;
    const agent = agentWith(adapter, () => {
      ran = true;
      return "sunny";
    });
    await agent.generateText("weather?", {
      approveToolCall: () => ({ action: "deny", reason: "not allowed" }),
    });
    expect(ran).toBe(false);
    const toolMsg = lastHistory().find((m) => m.role === "tool");
    expect(String(toolMsg!.content)).toContain("DENIED: not allowed");
  });

  it("edit substitutes the arguments the tool receives", async () => {
    const { adapter } = hitlAdapter();
    let received: Record<string, unknown> | null = null;
    const agent = agentWith(adapter, (args) => {
      received = args;
      return "ok";
    });
    const decision: ToolApproval = { action: "edit", arguments: { city: "Tokyo" } };
    await agent.generateText("weather?", { approveToolCall: () => decision });
    expect(received).toEqual({ city: "Tokyo" });
  });

  it("supports async approval (the pause makes no model call)", async () => {
    const { adapter } = hitlAdapter();
    const agent = agentWith(adapter, () => "ok");
    const result = await agent.generateText("weather?", {
      approveToolCall: async () => {
        await Promise.resolve();
        return { action: "approve" };
      },
    });
    expect(result.content).toBe("done");
  });
});
