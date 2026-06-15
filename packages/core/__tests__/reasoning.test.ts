import { describe, it, expect } from "vitest";
import { HaloAgentImpl } from "../src/session-impl.js";
import { MockAdapter, defaultUsage } from "./mock-adapter.js";
import { partsOf, type ChatParams } from "../src/index.js";

function agentWith(adapter: MockAdapter) {
  return new HaloAgentImpl({ adapter, system: "sys" });
}

describe("WS5 reasoning persistence", () => {
  it("send() returns reasoning and persists it as the first content part", async () => {
    const adapter = new MockAdapter();
    adapter.chatFn = async () => ({
      content: "The answer is 42.",
      toolCalls: [],
      usage: defaultUsage,
      reasoning: { text: "Let me think...", signature: "sig-1" },
    });

    const agent = agentWith(adapter);
    const result = await agent.send("hi");
    expect(result.reasoning).toEqual({ text: "Let me think...", signature: "sig-1" });

    // The persisted assistant message echoes reasoning first, then text.
    let captured: ChatParams | null = null;
    adapter.chatFn = async (params) => {
      captured = params;
      return { content: "ok", toolCalls: [], usage: defaultUsage };
    };
    await agent.send("again");

    const assistant = captured!.history.find((m) => m.role === "assistant")!;
    const parts = partsOf(assistant.content);
    expect(parts[0]).toEqual({ type: "reasoning", text: "Let me think...", signature: "sig-1" });
    expect(parts[1]).toEqual({ type: "text", text: "The answer is 42." });
  });

  it("keeps content as a plain string when there is no reasoning", async () => {
    const adapter = new MockAdapter();
    adapter.chatFn = async () => ({ content: "plain", toolCalls: [], usage: defaultUsage });
    const agent = agentWith(adapter);
    await agent.send("hi");

    let captured: ChatParams | null = null;
    adapter.chatFn = async (params) => {
      captured = params;
      return { content: "ok", toolCalls: [], usage: defaultUsage };
    };
    await agent.send("again");
    const assistant = captured!.history.find((m) => m.role === "assistant")!;
    expect(assistant.content).toBe("plain");
  });

  it("streamText captures reasoning-done into the persisted assistant message", async () => {
    const adapter = new MockAdapter();
    adapter.streamFn = async function* () {
      yield { type: "reasoning-delta", delta: "hmm" };
      yield { type: "reasoning-done", text: "hmm done", signature: "s2" };
      yield { type: "text-delta", delta: "answer" };
      yield { type: "done", usage: defaultUsage };
    };
    const agent = agentWith(adapter);
    const stream = agent.streamText("q");
    const chunks: string[] = [];
    for await (const c of stream.toAsyncIterable()) chunks.push(c.type);
    expect(chunks).toContain("reasoning-delta");
    expect(chunks).toContain("reasoning-done");

    // Next turn should echo the reasoning part.
    let captured: ChatParams | null = null;
    adapter.chatFn = async (params) => {
      captured = params;
      return { content: "ok", toolCalls: [], usage: defaultUsage };
    };
    await agent.send("next");
    const assistant = captured!.history.find((m) => m.role === "assistant")!;
    const parts = partsOf(assistant.content);
    expect(parts[0]).toEqual({ type: "reasoning", text: "hmm done", signature: "s2" });
  });
});
