import { describe, it, expect, vi, beforeEach } from "vitest";
import { GeminiAdapter } from "../src/index.js";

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

describe("GeminiAdapter", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("defaults to gemini-2.0-flash with a 1M context window", () => {
    const adapter = new GeminiAdapter({ apiKey: "key" });
    expect(adapter.modelId).toBe("gemini-2.0-flash");
    expect(adapter.contextWindow).toBe(1_000_000);
    expect(adapter.capabilities.caching).toEqual({ mode: "implicit" });
  });

  it("passes the API key as a query param and hits generateContent", async () => {
    const fetchMock = mockFetch(200, { candidates: [{ content: { parts: [{ text: "ok" }] } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new GeminiAdapter({ apiKey: "secret" });
    await adapter.chat({ prefix: [], history: [{ role: "user", content: "hi" }] });
    expect(fetchMock.mock.calls[0]![0]).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=secret",
    );
  });

  it("maps system → systemInstruction and assistant → model role", async () => {
    const fetchMock = mockFetch(200, { candidates: [{ content: { parts: [{ text: "ok" }] } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new GeminiAdapter({ apiKey: "key" });
    await adapter.chat({
      prefix: [{ role: "system", content: "be terse" }],
      history: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "hello" },
      ],
    });
    const body = lastBody(fetchMock);
    expect(body.systemInstruction).toEqual({ parts: [{ text: "be terse" }] });
    const contents = body.contents as { role: string; parts: unknown[] }[];
    expect(contents[0]).toEqual({ role: "user", parts: [{ text: "hi" }] });
    expect(contents[1]).toEqual({ role: "model", parts: [{ text: "hello" }] });
  });

  it("converts tool calls to functionCall and tool results to functionResponse", async () => {
    const fetchMock = mockFetch(200, { candidates: [{ content: { parts: [] } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new GeminiAdapter({ apiKey: "key" });
    await adapter.chat({
      prefix: [],
      history: [
        {
          role: "assistant",
          content: "",
          tool_calls: [
            { id: "c1", type: "function", function: { name: "get", arguments: '{"x":1}' } },
          ],
        },
        { role: "tool", content: "result-text", tool_call_id: "c1", name: "get" },
      ],
    });
    const contents = lastBody(fetchMock).contents as { role: string; parts: unknown[] }[];
    expect(contents[0]!.parts[0]).toEqual({ functionCall: { name: "get", args: { x: 1 } } });
    expect(contents[1]!.parts[0]).toEqual({
      functionResponse: { name: "get", response: { result: "result-text" } },
    });
  });

  it("wraps tools in functionDeclarations", async () => {
    const fetchMock = mockFetch(200, { candidates: [{ content: { parts: [] } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new GeminiAdapter({ apiKey: "key" });
    await adapter.chat({
      prefix: [],
      history: [],
      tools: [
        {
          type: "function",
          function: { name: "s", description: "d", parameters: { type: "object" } },
        },
      ],
    });
    const tools = lastBody(fetchMock).tools as { functionDeclarations: unknown[] }[];
    expect(tools[0]!.functionDeclarations[0]).toEqual({
      name: "s",
      description: "d",
      parameters: { type: "object" },
    });
  });

  it("converts inline base64 images and maps generationConfig", async () => {
    const fetchMock = mockFetch(200, { candidates: [{ content: { parts: [] } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new GeminiAdapter({ apiKey: "key" });
    await adapter.chat({
      prefix: [],
      history: [
        {
          role: "user",
          content: [
            { type: "image", image: { kind: "base64", data: "QQ==" }, mimeType: "image/webp" },
          ],
        },
      ],
      options: { temperature: 0.5, maxTokens: 256 },
    });
    const body = lastBody(fetchMock);
    const contents = body.contents as { parts: unknown[] }[];
    expect(contents[0]!.parts[0]).toEqual({
      inlineData: { mimeType: "image/webp", data: "QQ==" },
    });
    expect(body.generationConfig).toEqual({ temperature: 0.5, maxOutputTokens: 256 });
  });

  it("maps a JSON-schema response format to responseSchema", async () => {
    const fetchMock = mockFetch(200, { candidates: [{ content: { parts: [] } }] });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new GeminiAdapter({ apiKey: "key" });
    await adapter.chat({
      prefix: [],
      history: [],
      responseFormat: {
        type: "json_schema",
        json_schema: { name: "r", schema: { type: "object" } },
      },
    });
    const cfg = lastBody(fetchMock).generationConfig as Record<string, unknown>;
    expect(cfg.responseMimeType).toBe("application/json");
    expect(cfg.responseSchema).toEqual({ type: "object" });
  });

  it("chat() extracts text, function calls, and cached-token usage", async () => {
    const fetchMock = mockFetch(200, {
      candidates: [
        {
          content: {
            parts: [{ text: "answer" }, { functionCall: { name: "lookup", args: { id: 9 } } }],
          },
        },
      ],
      usageMetadata: {
        promptTokenCount: 200,
        candidatesTokenCount: 30,
        cachedContentTokenCount: 150,
      },
    });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new GeminiAdapter({ apiKey: "key" });
    const result = await adapter.chat({ prefix: [], history: [] });
    expect(result.content).toBe("answer");
    expect(result.toolCalls[0]).toMatchObject({
      function: { name: "lookup", arguments: '{"id":9}' },
    });
    expect(result.usage.promptTokens).toBe(200);
    expect(result.usage.caching!.hitTokens).toBe(150);
    expect(result.usage.caching!.missTokens).toBe(50);
  });

  it("chat() throws a labeled error on non-ok responses", async () => {
    const fetchMock = mockFetch(403, { error: "denied" });
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new GeminiAdapter({ apiKey: "key" });
    await expect(adapter.chat({ prefix: [], history: [] })).rejects.toThrow("Gemini 403:");
  });

  it("stream() yields text deltas then a done chunk with usage", async () => {
    const fetchMock = mockStreamFetch([
      'data: {"candidates":[{"content":{"parts":[{"text":"He"}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"llo"}]}}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":2,"cachedContentTokenCount":8}}\n\n',
    ]);
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new GeminiAdapter({ apiKey: "key" });
    const chunks: unknown[] = [];
    for await (const c of adapter.stream({ prefix: [], history: [] })) chunks.push(c);
    expect(chunks[0]).toEqual({ type: "text-delta", delta: "He" });
    expect(chunks[1]).toEqual({ type: "text-delta", delta: "llo" });
    const done = chunks.at(-1) as { type: string; usage: { caching: { hitTokens: number } } };
    expect(done.type).toBe("done");
    expect(done.usage.caching.hitTokens).toBe(8);
  });

  it("stream() emits a ready chunk for a streamed function call", async () => {
    const fetchMock = mockStreamFetch([
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"go","args":{"a":1}}}]}}]}\n\n',
    ]);
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new GeminiAdapter({ apiKey: "key" });
    const chunks: unknown[] = [];
    for await (const c of adapter.stream({ prefix: [], history: [] })) chunks.push(c);
    const ready = chunks.find((c) => (c as { type: string }).type === "tool-call-ready") as {
      call: { function: { name: string; arguments: string } };
    };
    expect(ready.call.function.name).toBe("go");
    expect(ready.call.function.arguments).toBe('{"a":1}');
  });

  it("stream() builds the SSE endpoint with alt=sse", async () => {
    const fetchMock = mockStreamFetch([]);
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new GeminiAdapter({ apiKey: "key" });
    for await (const _ of adapter.stream({ prefix: [], history: [] })) void _;
    expect(fetchMock.mock.calls[0]![0]).toContain(":streamGenerateContent?alt=sse&key=key");
  });
});
