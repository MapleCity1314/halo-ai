import { describe, it, expect } from "vitest";
import { HaloAgentImpl } from "../src/session-impl.js";
import { StableContext } from "../src/cache-segment.js";
import {
  MockAdapter,
  defaultUsage,
  cacheMissUsage,
  sampleToolCall,
  sampleToolSpec,
} from "./mock-adapter.js";
import type { ToolCall } from "../src/session.js";

function createAdapter() {
  return new MockAdapter();
}

function createAgent(adapter: MockAdapter, opts?: { tools?: ToolCall[] }) {
  return new HaloAgentImpl({
    adapter,
    system: "You are a helpful assistant.",
    tools: opts?.tools ? undefined : [sampleToolSpec],
  });
}

describe("HaloAgentImpl", () => {
  // --- send() ---

  it("send returns content and updates stats", async () => {
    const adapter = createAdapter();
    adapter.chatFn = async () => ({
      content: "Hello!",
      toolCalls: [],
      usage: defaultUsage,
    });

    const agent = createAgent(adapter);
    const result = await agent.send("hi");

    expect(result.content).toBe("Hello!");
    expect(result.toolCalls).toEqual([]);
    expect(agent.stats.turns).toBe(1);
    expect(agent.stats.totalPromptTokens).toBe(100);
    expect(agent.stats.totalCompletionTokens).toBe(50);
  });

  it("send accumulates stats across multiple calls", async () => {
    const adapter = createAdapter();
    let callCount = 0;
    adapter.chatFn = async () => {
      callCount++;
      return { content: `msg${callCount}`, toolCalls: [], usage: defaultUsage };
    };

    const agent = createAgent(adapter);
    await agent.send("a");
    await agent.send("b");

    expect(agent.stats.turns).toBe(2);
    expect(agent.stats.totalPromptTokens).toBe(200);
    expect(agent.stats.totalCompletionTokens).toBe(100);
  });

  it("send emits cache:miss on second turn when cache miss occurs", async () => {
    const adapter = createAdapter();
    const events: unknown[] = [];

    let callCount = 0;
    adapter.chatFn = async () => {
      callCount++;
      return {
        content: "ok",
        toolCalls: [],
        usage: callCount === 1 ? defaultUsage : cacheMissUsage,
      };
    };

    const agent = new HaloAgentImpl({
      adapter,
      system: "You are helpful.",
      on: (event, payload) => events.push({ event, payload }),
    });

    await agent.send("a");
    await agent.send("b");

    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0]).toHaveProperty("event", "cache:miss");
  });

  it("send accumulates cache stats", async () => {
    const adapter = createAdapter();
    adapter.chatFn = async () => ({
      content: "ok",
      toolCalls: [],
      usage: defaultUsage,
    });

    const agent = createAgent(adapter);
    await agent.send("a");

    expect(agent.stats.caching).toBeDefined();
    expect(agent.stats.caching!.totalCacheHitTokens).toBe(80);
    expect(agent.stats.caching!.totalCacheMissTokens).toBe(20);
    expect(agent.stats.caching!.estimatedSavingsUsd).toBeGreaterThan(0);
  });

  it("send records assistant message in log", async () => {
    const adapter = createAdapter();
    adapter.chatFn = async () => ({
      content: "Hello!",
      toolCalls: [],
      usage: defaultUsage,
    });

    const agent = createAgent(adapter);
    await agent.send("hi");

    // Second send: history should contain [user:"hi", assistant:"Hello!", user:"next"]
    adapter.chatFn = async (params) => {
      // The second-to-last history entry should be the previous assistant response
      const assistant = params.history[params.history.length - 2];
      expect(assistant!.role).toBe("assistant");
      expect(assistant!.content).toBe("Hello!");
      return { content: "ok", toolCalls: [], usage: defaultUsage };
    };
    await agent.send("next");
  });

  // --- run() with tool calls ---

  it("generateText loops on tool calls", async () => {
    const adapter = createAdapter();
    let callCount = 0;
    adapter.chatFn = async () => {
      callCount++;
      if (callCount === 1) {
        return { content: "", toolCalls: [sampleToolCall], usage: defaultUsage };
      }
      return { content: "Done!", toolCalls: [], usage: defaultUsage };
    };

    const agent = createAgent(adapter);
    const steps: { step: number }[] = [];

    const result = await agent.generateText("do it", {
      onToolCall: async () => ({ toolCallId: "call_1", output: "sunny" }),
      onStep: (s) => steps.push(s),
    });

    expect(result.content).toBe("Done!");
    expect(steps.length).toBe(1);
    expect(steps[0]!.step).toBe(1);
    expect(steps[0]!.toolCalls).toEqual([sampleToolCall]);
    expect(agent.stats.turns).toBe(2); // two model calls
  });

  it("generateText stops at maxSteps", async () => {
    const adapter = createAdapter();
    adapter.chatFn = async () => ({
      content: "",
      toolCalls: [sampleToolCall],
      usage: defaultUsage,
    });

    const agent = createAgent(adapter);
    const result = await agent.generateText("do it", {
      maxSteps: 2,
      onToolCall: async () => ({ toolCallId: "call_1", output: "ok" }),
    });

    expect(result.toolCalls).toEqual([sampleToolCall]);
    expect(agent.stats.turns).toBe(3); // initial + 2 steps (2 tool rounds)
  });

  it("generateText stops when no onToolCall provided", async () => {
    const adapter = createAdapter();
    adapter.chatFn = async () => ({
      content: "",
      toolCalls: [sampleToolCall],
      usage: defaultUsage,
    });

    const agent = createAgent(adapter);
    const result = await agent.generateText("do it");

    // No onToolCall -> tools not executed, loop stops after first call
    expect(result.toolCalls).toEqual([sampleToolCall]);
    expect(agent.stats.turns).toBe(1);
  });

  // --- submitToolResult ---

  it("submitToolResult feeds tool result and calls model again", async () => {
    const adapter = createAdapter();
    adapter.chatFn = async () => ({
      content: "Done after tool",
      toolCalls: [],
      usage: defaultUsage,
    });

    const agent = createAgent(adapter);
    const result = await agent.submitToolResult({
      toolCallId: "call_1",
      output: "result data",
    });

    expect(result.content).toBe("Done after tool");
    // submitToolResult doesn't log user message, so turns=1
    expect(agent.stats.turns).toBe(1);
  });

  it("submitToolResult with error marks isError", async () => {
    const adapter = createAdapter();
    adapter.chatFn = async () => ({
      content: "Handled error",
      toolCalls: [],
      usage: defaultUsage,
    });

    const agent = createAgent(adapter);
    const result = await agent.submitToolResult({
      toolCallId: "call_1",
      output: "something went wrong",
      isError: true,
    });

    expect(result.content).toBe("Handled error");
  });

  // --- clearLog ---

  it("clearLog resets history but preserves prefix", async () => {
    const adapter = createAdapter();
    adapter.chatFn = async () => ({
      content: "ok",
      toolCalls: [],
      usage: defaultUsage,
    });

    const agent = createAgent(adapter);
    await agent.send("first");
    agent.clearLog();

    adapter.chatFn = async (params) => {
      // After clearLog, history has only the current user message, no prior assistant.
      expect(params.prefix.length).toBe(1); // system
      expect(params.history.length).toBe(1); // user:"second"
      return { content: "fresh", toolCalls: [], usage: defaultUsage };
    };

    const result = await agent.send("second");
    expect(result.content).toBe("fresh");
  });

  // --- Repair strategy ---

  it("applies repair strategy when tool calls present", async () => {
    const adapter = createAdapter();
    adapter.chatFn = async () => ({
      content: "[]",
      toolCalls: [sampleToolCall],
      usage: defaultUsage,
    });

    const repairEvents: unknown[] = [];
    const agent = new HaloAgentImpl({
      adapter,
      system: "You are helpful.",
      repair: {
        repair: (calls, _raw) => ({
          toolCalls: calls,
          fixed: 0,
          suppressed: 1,
          notes: ["suppressed test"],
        }),
      },
      on: (event, payload) => repairEvents.push({ event, payload }),
    });

    const result = await agent.send("test");
    expect(result.toolCalls).toEqual([sampleToolCall]);
    expect(repairEvents.length).toBe(1);
  });

  // --- Context truncation ---

  it("context strategy triggers context:truncated event", async () => {
    const adapter = createAdapter();
    // Return a very long response to trigger truncation via char limit
    const longMsg = "x".repeat(1_000_000);

    const truncateEvents: unknown[] = [];
    adapter.chatFn = async () => ({
      content: longMsg,
      toolCalls: [],
      usage: defaultUsage,
    });

    const agent = new HaloAgentImpl({
      adapter,
      system: "You are helpful.",
      context: {
        prepare: (prefix, history, _ctxMax) => {
          // Force truncation: drop all history
          return {
            history: [],
            modified: true,
            droppedCount: history.length,
          };
        },
      },
      on: (event, payload) => truncateEvents.push({ event, payload }),
    });

    await agent.send("hi");
    // A modifying context strategy now signals both the truncation and the
    // cache miss it induces (WS3.5a).
    expect(truncateEvents.some((e) => e.event === "context:truncated")).toBe(true);
    expect(
      truncateEvents.some(
        (e) =>
          e.event === "cache:miss" && (e.payload as { type: string }).type === "truncation-induced",
      ),
    ).toBe(true);
  });

  // --- Cache-aware context segments (RAG / memory) ---

  it("assembles context segments before volatile history with cache anchors", async () => {
    const adapter = createAdapter();
    const rag = new StableContext({
      id: "rag",
      kind: "rag",
      messages: [{ role: "user", content: "retrieved context" }],
    });

    const agent = new HaloAgentImpl({ adapter, system: "You are helpful." });
    agent.setContextSegments([rag]);

    adapter.chatFn = async (params) => {
      // History tail = [ragDoc, userMessage]; rag sits before the volatile message.
      expect(params.history[0]!.content).toBe("retrieved context");
      expect(params.history[params.history.length - 1]!.content).toBe("q");
      // An anchor of kind "rag" must be present.
      expect(params.cacheAnchors?.some((a) => a.anchor.kind === "rag")).toBe(true);
      return { content: "ok", toolCalls: [], usage: defaultUsage };
    };

    await agent.send("q");
  });

  it("emits cache:miss (context-changed) when a context segment changes", async () => {
    const adapter = createAdapter();
    adapter.chatFn = async () => ({ content: "ok", toolCalls: [], usage: defaultUsage });

    const rag = new StableContext({
      id: "rag",
      kind: "rag",
      messages: [{ role: "user", content: "v1" }],
    });
    const events: { event: string; payload: unknown }[] = [];
    const agent = new HaloAgentImpl({
      adapter,
      system: "You are helpful.",
      on: (event, payload) => events.push({ event, payload }),
    });
    agent.setContextSegments([rag]);

    await agent.send("first"); // cold — no invalidation
    rag.setMessages([{ role: "user", content: "v2" }]);
    await agent.send("second"); // rag changed → context-changed miss

    const contextMiss = events.find(
      (e) =>
        e.event === "cache:miss" && (e.payload as { type?: string }).type === "context-changed",
    );
    expect(contextMiss).toBeDefined();
  });
});
