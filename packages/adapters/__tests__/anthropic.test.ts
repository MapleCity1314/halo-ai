import { describe, it, expect, vi, beforeEach } from "vitest";
import { AnthropicAdapter } from "../src/index.js";
import type { CacheAnchorEntry } from "@halo-sdk/core";

function mockFetch(status: number, data: unknown) {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(data),
    json: async () => data,
  });
}

function mockStreamFetch(chunks: string[]) {
  const encoder = new TextEncoder();
  let index = 0;
  const readable = new ReadableStream({
    pull(ctrl) {
      if (index < chunks.length) {
        ctrl.enqueue(encoder.encode(chunks[index]!));
        index++;
      } else {
        ctrl.close();
      }
    },
  });
  return vi.fn().mockResolvedValue({ ok: true, status: 200, body: readable, text: async () => "" });
}

function lastBody(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> {
  return JSON.parse(fetchMock.mock.calls.at(-1)![1]!.body as string);
}

/** Build a long text block guaranteed to exceed the 1024-token min threshold. */
function bigText(approxTokens: number): string {
  return "x".repeat(approxTokens * 4);
}

describe("AnthropicAdapter", () => {
  beforeEach(() => vi.restoreAllMocks());

  // --- defaults & capabilities ---

  it("declares explicit caching with a 4-breakpoint budget", () => {
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    expect(adapter.modelId).toBe("claude-opus-4-8");
    expect(adapter.contextWindow).toBe(200_000);
    expect(adapter.capabilities.vision).toBe(true);
    expect(adapter.capabilities.caching).toEqual({
      mode: "explicit",
      maxBreakpoints: 4,
      minTokensPerBreakpoint: 1024,
    });
  });

  it("sends x-api-key and anthropic-version headers", async () => {
    const fetchMock = mockFetch(200, { content: [{ type: "text", text: "ok" }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    await adapter.chat({ prefix: [], history: [] });
    const headers = fetchMock.mock.calls[0]![1]!.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-ant");
    expect(headers["anthropic-version"]).toBe("2023-06-01");
  });

  // --- request shaping ---

  it("hoists system messages into the top-level system field", async () => {
    const fetchMock = mockFetch(200, { content: [{ type: "text", text: "ok" }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    await adapter.chat({
      prefix: [{ role: "system", content: "You are helpful." }],
      history: [{ role: "user", content: "Hi" }],
    });
    const body = lastBody(fetchMock);
    // The lone system block is the most-stable region → gets a default breakpoint.
    expect(body.system).toEqual([
      { type: "text", text: "You are helpful.", cache_control: { type: "ephemeral" } },
    ]);
    const messages = body.messages as Record<string, unknown>[];
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ role: "user", content: [{ type: "text", text: "Hi" }] });
  });

  it("requires max_tokens (default 4096, overridable)", async () => {
    const fetchMock = mockFetch(200, { content: [] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    await adapter.chat({ prefix: [], history: [] });
    expect(lastBody(fetchMock).max_tokens).toBe(4096);
    await adapter.chat({ prefix: [], history: [], options: { maxTokens: 100 } });
    expect(lastBody(fetchMock).max_tokens).toBe(100);
  });

  it("converts assistant tool_calls into tool_use blocks and tool results into tool_result", async () => {
    const fetchMock = mockFetch(200, { content: [] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    await adapter.chat({
      prefix: [],
      history: [
        {
          role: "assistant",
          content: "",
          tool_calls: [
            { id: "tc1", type: "function", function: { name: "get", arguments: '{"x":1}' } },
          ],
        },
        { role: "tool", content: "42", tool_call_id: "tc1" },
      ],
    });
    const messages = lastBody(fetchMock).messages as { role: string; content: unknown[] }[];
    expect(messages[0]!.content[0]).toEqual({
      type: "tool_use",
      id: "tc1",
      name: "get",
      input: { x: 1 },
    });
    expect(messages[1]).toEqual({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "tc1", content: "42" }],
    });
  });

  it("maps tool specs to name/description/input_schema", async () => {
    const fetchMock = mockFetch(200, { content: [] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    await adapter.chat({
      prefix: [],
      history: [],
      tools: [
        {
          type: "function",
          function: { name: "search", description: "find", parameters: { type: "object" } },
        },
      ],
    });
    const tools = lastBody(fetchMock).tools as Record<string, unknown>[];
    expect(tools[0]).toMatchObject({
      name: "search",
      description: "find",
      input_schema: { type: "object" },
    });
  });

  it("converts base64 image parts to base64 image blocks", async () => {
    const fetchMock = mockFetch(200, { content: [] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    await adapter.chat({
      prefix: [],
      history: [
        {
          role: "user",
          content: [
            { type: "image", image: { kind: "base64", data: "Zm9v" }, mimeType: "image/png" },
          ],
        },
      ],
    });
    const messages = lastBody(fetchMock).messages as { content: unknown[] }[];
    expect(messages[0]!.content[0]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "Zm9v" },
    });
  });

  // --- breakpoint placement (the explicit-caching moat) ---

  it("places cache_control on the last tool and last system block by default", async () => {
    const fetchMock = mockFetch(200, { content: [] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    await adapter.chat({
      prefix: [{ role: "system", content: "sys" }],
      history: [{ role: "user", content: "hi" }],
      tools: [
        { type: "function", function: { name: "a", description: "d", parameters: {} } },
        { type: "function", function: { name: "b", description: "d", parameters: {} } },
      ],
    });
    const body = lastBody(fetchMock);
    const tools = body.tools as Record<string, unknown>[];
    expect(tools[0]!.cache_control).toBeUndefined();
    expect(tools[1]!.cache_control).toEqual({ type: "ephemeral" });
    const system = body.system as Record<string, unknown>[];
    expect(system[0]!.cache_control).toEqual({ type: "ephemeral" });
  });

  it("honors an in-history anchor above the min-token threshold", async () => {
    const fetchMock = mockFetch(200, { content: [] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });

    // combined = [system(0), rag(1), user(2)]; anchor the rag block at index 1.
    const anchors: CacheAnchorEntry[] = [
      {
        messageIndex: 1,
        anchor: { id: "rag-1", kind: "rag", fingerprint: "fp" },
      },
    ];
    await adapter.chat({
      prefix: [
        { role: "system", content: "sys" },
        { role: "user", content: bigText(2000) },
      ],
      history: [{ role: "user", content: "question" }],
      cacheAnchors: anchors,
    });
    const messages = lastBody(fetchMock).messages as { content: { cache_control?: unknown }[] }[];
    // messages[0] is the anchored RAG block (combined index 1).
    expect(messages[0]!.content.at(-1)!.cache_control).toEqual({ type: "ephemeral" });
    // messages[1] is the volatile question — must NOT be cached.
    expect(messages[1]!.content.at(-1)!.cache_control).toBeUndefined();
  });

  it("drops sub-threshold anchors (coalesced under a later breakpoint)", async () => {
    const fetchMock = mockFetch(200, { content: [] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    const anchors: CacheAnchorEntry[] = [
      { messageIndex: 0, anchor: { id: "rag-1", kind: "rag", fingerprint: "fp" } },
    ];
    await adapter.chat({
      prefix: [],
      history: [{ role: "user", content: "tiny" }],
      cacheAnchors: anchors,
    });
    const messages = lastBody(fetchMock).messages as { content: { cache_control?: unknown }[] }[];
    expect(messages[0]!.content.at(-1)!.cache_control).toBeUndefined();
  });

  // --- response parsing ---

  it("chat() extracts text + tool_use and maps split cache counters", async () => {
    const fetchMock = mockFetch(200, {
      content: [
        { type: "text", text: "thinking... " },
        { type: "tool_use", id: "t1", name: "calc", input: { a: 2 } },
      ],
      usage: {
        input_tokens: 30,
        output_tokens: 12,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 20,
      },
    });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    const result = await adapter.chat({ prefix: [], history: [] });
    expect(result.content).toBe("thinking... ");
    expect(result.toolCalls[0]).toEqual({
      id: "t1",
      type: "function",
      function: { name: "calc", arguments: '{"a":2}' },
    });
    // hit = cache_read; miss = input + cache_creation; prompt = input+read+create
    expect(result.usage.promptTokens).toBe(150);
    expect(result.usage.completionTokens).toBe(12);
    expect(result.usage.caching!.hitTokens).toBe(100);
    expect(result.usage.caching!.missTokens).toBe(50);
    expect(result.usage.caching!.hitRate).toBeCloseTo(100 / 150);
  });

  it("chat() throws a labeled error on non-ok responses", async () => {
    const fetchMock = mockFetch(400, { error: "bad" });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    await expect(adapter.chat({ prefix: [], history: [] })).rejects.toThrow("Anthropic 400:");
  });

  // --- streaming ---

  it("stream() yields text deltas, assembles tool calls, and reports usage", async () => {
    const fetchMock = mockStreamFetch([
      'data: {"type":"message_start","message":{"usage":{"input_tokens":10,"cache_read_input_tokens":90}}}\n\n',
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"lo"}}\n\n',
      'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t1","name":"get"}}\n\n',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"a\\":1}"}}\n\n',
      'data: {"type":"message_delta","usage":{"output_tokens":7}}\n\n',
      'data: {"type":"message_stop"}\n\n',
    ]);
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    const chunks: unknown[] = [];
    for await (const c of adapter.stream({ prefix: [], history: [] })) chunks.push(c);

    expect(chunks.filter((c) => (c as { type: string }).type === "text-delta")).toEqual([
      { type: "text-delta", delta: "Hel" },
      { type: "text-delta", delta: "lo" },
    ]);
    const ready = chunks.find((c) => (c as { type: string }).type === "tool-call-ready") as {
      call: { id: string; function: { name: string; arguments: string } };
    };
    expect(ready.call.id).toBe("t1");
    expect(ready.call.function.name).toBe("get");
    expect(ready.call.function.arguments).toBe('{"a":1}');
    const done = chunks.at(-1) as {
      type: string;
      usage: { promptTokens: number; completionTokens: number };
    };
    expect(done.type).toBe("done");
    expect(done.usage.promptTokens).toBe(100); // input 10 + read 90
    expect(done.usage.completionTokens).toBe(7);
  });

  it("stream() throws a labeled error on non-ok responses", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      body: null,
      text: async () => "no",
    });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    const it = adapter.stream({ prefix: [], history: [] });
    await expect(it.next()).rejects.toThrow("Anthropic 401:");
  });

  // --- extended thinking (WS5) ---

  it("sends the thinking param when configured", async () => {
    const fetchMock = mockFetch(200, { content: [] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant", thinking: { budgetTokens: 2048 } });
    await adapter.chat({ prefix: [], history: [] });
    expect(lastBody(fetchMock).thinking).toEqual({ type: "enabled", budget_tokens: 2048 });
  });

  it("chat() parses a thinking block into reasoning", async () => {
    const fetchMock = mockFetch(200, {
      content: [
        { type: "thinking", thinking: "step by step", signature: "sig-x" },
        { type: "text", text: "answer" },
      ],
      usage: { input_tokens: 5, output_tokens: 3 },
    });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    const result = await adapter.chat({ prefix: [], history: [] });
    expect(result.content).toBe("answer");
    expect(result.reasoning).toEqual({ text: "step by step", signature: "sig-x" });
  });

  it("echoes a persisted reasoning part back as a thinking block (signature preserved)", async () => {
    const fetchMock = mockFetch(200, { content: [] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    await adapter.chat({
      prefix: [],
      history: [
        {
          role: "assistant",
          content: [
            { type: "reasoning", text: "prior thought", signature: "sig-prev" },
            { type: "text", text: "prior answer" },
          ],
        },
      ],
    });
    const messages = lastBody(fetchMock).messages as { content: Record<string, unknown>[] }[];
    expect(messages[0]!.content[0]).toEqual({
      type: "thinking",
      thinking: "prior thought",
      signature: "sig-prev",
    });
    expect(messages[0]!.content[1]).toEqual({ type: "text", text: "prior answer" });
  });

  it("stream() emits reasoning-delta and reasoning-done for thinking blocks", async () => {
    const fetchMock = mockStreamFetch([
      'data: {"type":"message_start","message":{"usage":{"input_tokens":5}}}\n\n',
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"think "}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"more"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"S"}}\n\n',
      'data: {"type":"content_block_stop","index":0}\n\n',
      'data: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}\n\n',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"hi"}}\n\n',
      'data: {"type":"message_delta","usage":{"output_tokens":4}}\n\n',
      'data: {"type":"message_stop"}\n\n',
    ]);
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AnthropicAdapter({ apiKey: "sk-ant" });
    const chunks: unknown[] = [];
    for await (const c of adapter.stream({ prefix: [], history: [] })) chunks.push(c);

    expect(chunks.filter((c) => (c as { type: string }).type === "reasoning-delta")).toEqual([
      { type: "reasoning-delta", delta: "think " },
      { type: "reasoning-delta", delta: "more" },
    ]);
    const done = chunks.find((c) => (c as { type: string }).type === "reasoning-done");
    expect(done).toEqual({ type: "reasoning-done", text: "think more", signature: "S" });
  });
});
