import { describe, it, expect, vi, beforeEach } from "vitest";
import { OpenAIAdapter, OpenAICompatibleAdapter } from "../src/index.js";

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

describe("OpenAIAdapter", () => {
  beforeEach(() => vi.restoreAllMocks());

  // --- defaults & capabilities ---

  it("defaults to gpt-4o-mini and the OpenAI endpoint", () => {
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    expect(adapter.modelId).toBe("gpt-4o-mini");
    expect(adapter.contextWindow).toBe(128_000);
    expect(adapter.capabilities.structuredOutput).toBe(true);
    expect(adapter.capabilities.vision).toBe(true);
    expect(adapter.capabilities.caching).toEqual({ mode: "implicit" });
  });

  it("exposes default pricing and accepts overrides", () => {
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    expect(adapter.pricing!.inputPricePer1k).toBeGreaterThan(0);
    const custom = new OpenAIAdapter({
      apiKey: "sk-test",
      pricing: { inputPricePer1k: 1, cachedInputPricePer1k: 0.5 },
    });
    expect(custom.pricing!.inputPricePer1k).toBe(1);
  });

  it("sends org/project headers when provided", async () => {
    const fetchMock = mockFetch(200, { choices: [{ message: { content: "ok" } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAIAdapter({
      apiKey: "sk-test",
      organization: "org-1",
      project: "proj-1",
    });
    await adapter.chat({ prefix: [], history: [] });
    const headers = fetchMock.mock.calls[0]![1]!.headers as Record<string, string>;
    expect(headers["OpenAI-Organization"]).toBe("org-1");
    expect(headers["OpenAI-Project"]).toBe("proj-1");
    expect(headers.Authorization).toBe("Bearer sk-test");
  });

  // --- chat() ---

  it("chat() returns content, tool calls, and cache usage from prompt_tokens_details", async () => {
    const fetchMock = mockFetch(200, {
      choices: [
        {
          message: {
            content: "Hi!",
            tool_calls: [{ id: "c1", type: "function", function: { name: "f", arguments: "{}" } }],
          },
        },
      ],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 20,
        prompt_tokens_details: { cached_tokens: 80 },
      },
    });
    vi.stubGlobal("fetch", fetchMock);

    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    const result = await adapter.chat({ prefix: [], history: [] });
    expect(result.content).toBe("Hi!");
    expect(result.toolCalls).toHaveLength(1);
    expect(result.usage.promptTokens).toBe(100);
    expect(result.usage.caching!.hitTokens).toBe(80);
    expect(result.usage.caching!.missTokens).toBe(20);
    expect(result.usage.caching!.hitRate).toBeCloseTo(0.8);
  });

  it("chat() passes string content through unchanged (byte-identical text path)", async () => {
    const fetchMock = mockFetch(200, { choices: [{ message: { content: "ok" } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    const prefix = [{ role: "system" as const, content: "You are helpful." }];
    const history = [{ role: "user" as const, content: "Hello" }];
    await adapter.chat({ prefix, history });

    const body = lastBody(fetchMock);
    const messages = body.messages as Record<string, unknown>[];
    expect(messages[0]).toEqual({ role: "system", content: "You are helpful." });
    expect(messages[1]).toEqual({ role: "user", content: "Hello" });
  });

  it("chat() converts image content parts to image_url", async () => {
    const fetchMock = mockFetch(200, { choices: [{ message: { content: "ok" } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    await adapter.chat({
      prefix: [],
      history: [
        {
          role: "user",
          content: [
            { type: "text", text: "what is this?" },
            { type: "image", image: { kind: "url", url: "https://x/y.png" } },
          ],
        },
      ],
    });

    const body = lastBody(fetchMock);
    const content = (body.messages as Record<string, unknown>[])[0]!.content as unknown[];
    expect(content).toEqual([
      { type: "text", text: "what is this?" },
      { type: "image_url", image_url: { url: "https://x/y.png" } },
    ]);
  });

  it("chat() encodes base64 images as data URLs", async () => {
    const fetchMock = mockFetch(200, { choices: [{ message: { content: "ok" } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    await adapter.chat({
      prefix: [],
      history: [
        {
          role: "user",
          content: [
            { type: "image", image: { kind: "base64", data: "AAAA" }, mimeType: "image/jpeg" },
          ],
        },
      ],
    });
    const body = lastBody(fetchMock);
    const content = (body.messages as Record<string, unknown>[])[0]!.content as Record<
      string,
      unknown
    >[];
    expect(content[0]).toEqual({
      type: "image_url",
      image_url: { url: "data:image/jpeg;base64,AAAA" },
    });
  });

  it("chat() collapses a single text part back to a string", async () => {
    const fetchMock = mockFetch(200, { choices: [{ message: { content: "ok" } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    await adapter.chat({
      prefix: [],
      history: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
    });
    const body = lastBody(fetchMock);
    expect((body.messages as Record<string, unknown>[])[0]!.content).toBe("hi");
  });

  it("chat() includes tools and response_format when provided", async () => {
    const fetchMock = mockFetch(200, { choices: [{ message: { content: "ok" } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    const tools = [
      { type: "function" as const, function: { name: "s", description: "d", parameters: {} } },
    ];
    const responseFormat = {
      type: "json_schema" as const,
      json_schema: { name: "r", schema: {} },
    };
    await adapter.chat({ prefix: [], history: [], tools, responseFormat });
    const body = lastBody(fetchMock);
    expect(body.tools).toEqual(tools);
    expect(body.response_format).toEqual(responseFormat);
  });

  it("chat() throws a labeled error on non-ok responses", async () => {
    const fetchMock = mockFetch(429, { error: "rate limit" });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    await expect(adapter.chat({ prefix: [], history: [] })).rejects.toThrow("OpenAI 429:");
  });

  // --- stream() ---

  it("stream() yields text deltas then a done chunk", async () => {
    const fetchMock = mockStreamFetch([
      'data: {"choices":[{"delta":{"content":"He"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"llo"}}]}\n\n',
      "data: [DONE]\n\n",
    ]);
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    const chunks: unknown[] = [];
    for await (const c of adapter.stream({ prefix: [], history: [] })) chunks.push(c);
    expect(chunks[0]).toEqual({ type: "text-delta", delta: "He" });
    expect(chunks[1]).toEqual({ type: "text-delta", delta: "llo" });
    expect(chunks.at(-1)).toEqual({
      type: "done",
      usage: { promptTokens: 0, completionTokens: 0 },
    });
  });

  it("stream() assembles tool-call deltas into a ready chunk", async () => {
    const fetchMock = mockStreamFetch([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"get","arguments":"{\\"a"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\":1}"}}]}}]}\n\n',
      "data: [DONE]\n\n",
    ]);
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    const chunks: unknown[] = [];
    for await (const c of adapter.stream({ prefix: [], history: [] })) chunks.push(c);
    const ready = chunks.find((c) => (c as { type: string }).type === "tool-call-ready") as {
      call: { id: string; function: { name: string; arguments: string } };
    };
    expect(ready.call.id).toBe("c1");
    expect(ready.call.function.name).toBe("get");
    expect(ready.call.function.arguments).toBe('{"a":1}');
  });

  it("stream() reports cache usage from a usage frame", async () => {
    const fetchMock = mockStreamFetch([
      'data: {"choices":[{"delta":{"content":"x"}}],"usage":{"prompt_tokens":50,"completion_tokens":10,"prompt_tokens_details":{"cached_tokens":40}}}\n\n',
    ]);
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    const chunks: unknown[] = [];
    for await (const c of adapter.stream({ prefix: [], history: [] })) chunks.push(c);
    const done = chunks.find((c) => (c as { type: string }).type === "done") as {
      usage: { caching: { hitTokens: number; missTokens: number } };
    };
    expect(done.usage.caching.hitTokens).toBe(40);
    expect(done.usage.caching.missTokens).toBe(10);
  });

  it("stream() sets stream_options for usage reporting", async () => {
    const fetchMock = mockStreamFetch(["data: [DONE]\n\n"]);
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    for await (const _ of adapter.stream({ prefix: [], history: [] })) void _;
    const body = lastBody(fetchMock);
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
  });

  it("stream() keeps real usage when a [DONE] frame follows the usage frame", async () => {
    const fetchMock = mockStreamFetch([
      'data: {"choices":[{"delta":{"content":"x"}}],"usage":{"prompt_tokens":50,"completion_tokens":10,"prompt_tokens_details":{"cached_tokens":40}}}\n\n',
      "data: [DONE]\n\n",
    ]);
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAIAdapter({ apiKey: "sk-test" });
    const chunks: { type: string; usage?: { promptTokens: number } }[] = [];
    for await (const c of adapter.stream({ prefix: [], history: [] }))
      chunks.push(c as { type: string; usage?: { promptTokens: number } });
    const done = chunks.filter((c) => c.type === "done");
    expect(done).toHaveLength(1);
    expect(done[0]!.usage!.promptTokens).toBe(50);
  });
});

describe("OpenAICompatibleAdapter (generic)", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("targets a custom base URL and model with merged headers", async () => {
    const fetchMock = mockFetch(200, { choices: [{ message: { content: "ok" } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAICompatibleAdapter({
      apiKey: "key",
      model: "llama-3.3",
      baseUrl: "https://gateway.local/v1/",
      headers: { "X-Tenant": "acme" },
    });
    await adapter.chat({ prefix: [], history: [{ role: "user", content: "hi" }] });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://gateway.local/v1/chat/completions",
      expect.anything(),
    );
    const headers = fetchMock.mock.calls[0]![1]!.headers as Record<string, string>;
    expect(headers["X-Tenant"]).toBe("acme");
  });

  it("falls back to DeepSeek-style cache usage fields", async () => {
    const fetchMock = mockFetch(200, {
      choices: [{ message: { content: "ok" } }],
      usage: { prompt_tokens: 100, completion_tokens: 5, prompt_cache_hit_tokens: 70 },
    });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAICompatibleAdapter({
      apiKey: "k",
      model: "m",
      baseUrl: "https://x/v1",
    });
    const result = await adapter.chat({ prefix: [], history: [] });
    expect(result.usage.caching!.hitTokens).toBe(70);
    expect(result.usage.caching!.missTokens).toBe(30);
  });

  it("defaults structuredOutput/vision off and caching to implicit", () => {
    const adapter = new OpenAICompatibleAdapter({ apiKey: "k", model: "m", baseUrl: "https://x" });
    expect(adapter.capabilities.structuredOutput).toBe(false);
    expect(adapter.capabilities.vision).toBe(false);
    expect(adapter.capabilities.caching).toEqual({ mode: "implicit" });
  });

  it("labels errors generically", async () => {
    const fetchMock = mockFetch(500, { error: "boom" });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new OpenAICompatibleAdapter({ apiKey: "k", model: "m", baseUrl: "https://x" });
    await expect(adapter.chat({ prefix: [], history: [] })).rejects.toThrow(
      "OpenAI-compatible 500:",
    );
  });
});
