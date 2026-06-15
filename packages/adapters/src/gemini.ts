import {
  textOf,
  type ChatParams,
  type ContentPart,
  type ModelAdapter,
  type ModelCallOptions,
  type ModelCapabilities,
  type PricingInfo,
  type ToolCall,
  type ToolSpec,
  type TurnChunk,
  type Usage,
} from "@halo-sdk/core";
import { imageBase64 } from "./internal/images.js";
import { readSSE } from "./internal/sse.js";

// ── Gemini wire types ──

type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }
  | { fileData: { mimeType?: string; fileUri: string } }
  | { functionCall: { name: string; args: Record<string, unknown> } }
  | { functionResponse: { name: string; response: Record<string, unknown> } };

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

interface GeminiUsage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  cachedContentTokenCount?: number;
}

interface GeminiResponse {
  candidates?: {
    content?: { parts?: GeminiPart[] };
  }[];
  usageMetadata?: GeminiUsage;
}

export interface GeminiAdapterOptions {
  apiKey: string;
  /** Defaults to `gemini-2.0-flash`. */
  model?: string;
  /** Defaults to `https://generativelanguage.googleapis.com/v1beta`. */
  baseUrl?: string;
  pricing?: PricingInfo;
}

/** Gemini Flash pricing (USD per 1K tokens). Override via `pricing`. */
const DEFAULT_PRICING: PricingInfo = {
  inputPricePer1k: 0.0001,
  cachedInputPricePer1k: 0.000025,
};

/**
 * Adapter for the Google Gemini `generateContent` API.
 *
 * Gemini caches **implicitly** (reported via
 * `usageMetadata.cachedContentTokenCount`) — anchors are diagnostics-only. The
 * OpenAI-shaped {@link ChatMessage} stream is translated to Gemini's
 * `systemInstruction` + `contents` (roles `user`/`model`, tool calls as
 * `functionCall`/`functionResponse` parts).
 */
export class GeminiAdapter implements ModelAdapter {
  readonly modelId: string;
  readonly contextWindow = 1_000_000;
  readonly capabilities: ModelCapabilities = {
    toolUse: true,
    streaming: true,
    structuredOutput: true,
    vision: true,
    caching: { mode: "implicit" },
  };
  readonly pricing: PricingInfo;

  private readonly _apiKey: string;
  private readonly _baseUrl: string;

  constructor(opts: GeminiAdapterOptions) {
    this._apiKey = opts.apiKey;
    this.modelId = opts.model ?? "gemini-2.0-flash";
    this._baseUrl = (opts.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta").replace(
      /\/+$/,
      "",
    );
    this.pricing = opts.pricing ?? DEFAULT_PRICING;
  }

  async chat(params: ChatParams): Promise<{
    content: string;
    toolCalls: ToolCall[];
    usage: Usage;
  }> {
    const body = this._buildBody(params);
    const url = `${this._baseUrl}/models/${this.modelId}:generateContent?key=${this._apiKey}`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!resp.ok) {
      throw new Error(`Gemini ${resp.status}: ${await resp.text()}`);
    }

    const data = (await resp.json()) as GeminiResponse;
    const parts = data.candidates?.[0]?.content?.parts ?? [];

    let content = "";
    const toolCalls: ToolCall[] = [];
    let callIdx = 0;
    for (const part of parts) {
      if ("text" in part) {
        content += part.text;
      } else if ("functionCall" in part) {
        toolCalls.push({
          id: `call_${callIdx++}`,
          type: "function",
          function: {
            name: part.functionCall.name,
            arguments: JSON.stringify(part.functionCall.args ?? {}),
          },
        });
      }
    }

    return { content, toolCalls, usage: this._toUsage(data.usageMetadata) };
  }

  async *stream(params: ChatParams): AsyncGenerator<TurnChunk> {
    const body = this._buildBody(params);
    const url = `${this._baseUrl}/models/${this.modelId}:streamGenerateContent?alt=sse&key=${this._apiKey}`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(body),
    });

    if (!resp.ok || !resp.body) {
      throw new Error(`Gemini ${resp.status}: ${await resp.text().catch(() => "")}`);
    }

    let callIdx = 0;
    let lastUsage: GeminiUsage | undefined;
    const readyCalls: TurnChunk[] = [];

    for await (const data of readSSE(resp.body)) {
      let json: GeminiResponse;
      try {
        json = JSON.parse(data) as GeminiResponse;
      } catch {
        continue;
      }

      if (json.usageMetadata) lastUsage = json.usageMetadata;
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if ("text" in part && part.text) {
          yield { type: "text-delta", delta: part.text };
        } else if ("functionCall" in part) {
          const index = callIdx++;
          const call: ToolCall = {
            id: `call_${index}`,
            type: "function",
            function: {
              name: part.functionCall.name,
              arguments: JSON.stringify(part.functionCall.args ?? {}),
            },
          };
          // Gemini emits whole function calls (no token-by-token deltas).
          yield {
            type: "tool-call-delta",
            index,
            name: call.function.name,
            argumentsDelta: call.function.arguments,
          };
          readyCalls.push({ type: "tool-call-ready", index, call });
        }
      }
    }

    for (const ready of readyCalls) yield ready;
    yield { type: "done", usage: this._toUsage(lastUsage) };
  }

  // ── internals ──

  private _buildBody(params: ChatParams): Record<string, unknown> {
    const { prefix, history, tools, responseFormat, options } = params;
    const combined = [...prefix, ...history];

    const systemParts: GeminiPart[] = [];
    const contents: GeminiContent[] = [];

    for (const m of combined) {
      if (m.role === "system") {
        systemParts.push(...this._toParts(m.content));
        continue;
      }
      if (m.role === "tool") {
        contents.push({
          role: "user",
          parts: [
            {
              functionResponse: {
                name: m.name ?? m.tool_call_id ?? "tool",
                response: { result: textOf(m.content) },
              },
            },
          ],
        });
        continue;
      }
      if (m.role === "assistant") {
        const parts = this._toParts(m.content);
        if (m.tool_calls) {
          for (const tc of m.tool_calls) {
            parts.push({
              functionCall: {
                name: tc.function.name,
                args: this._parseArgs(tc.function.arguments),
              },
            });
          }
        }
        contents.push({ role: "model", parts });
        continue;
      }
      contents.push({ role: "user", parts: this._toParts(m.content) });
    }

    const body: Record<string, unknown> = { contents };
    if (systemParts.length) body.systemInstruction = { parts: systemParts };

    const geminiTools = this._toTools(tools);
    if (geminiTools) body.tools = geminiTools;

    const generationConfig = this._buildGenerationConfig(options, responseFormat);
    if (Object.keys(generationConfig).length) body.generationConfig = generationConfig;

    return body;
  }

  private _toParts(content: string | ContentPart[]): GeminiPart[] {
    if (typeof content === "string") {
      return content.length > 0 ? [{ text: content }] : [];
    }
    const out: GeminiPart[] = [];
    for (const part of content) {
      switch (part.type) {
        case "text":
          if (part.text) out.push({ text: part.text });
          break;
        case "image": {
          const resolved = imageBase64(part.image, part.mimeType);
          if ("url" in resolved) {
            out.push({ fileData: { mimeType: part.mimeType, fileUri: resolved.url } });
          } else {
            out.push({ inlineData: { mimeType: resolved.mediaType, data: resolved.data } });
          }
          break;
        }
        case "tool_result": {
          const text = textOf(part.output);
          if (text) out.push({ text });
          break;
        }
        case "reasoning":
          break;
      }
    }
    return out;
  }

  private _toTools(tools: ToolSpec[] | undefined): unknown[] | undefined {
    if (!tools?.length) return undefined;
    return [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.function.name,
          description: t.function.description,
          parameters: t.function.parameters,
        })),
      },
    ];
  }

  private _buildGenerationConfig(
    options: ModelCallOptions | undefined,
    responseFormat: ChatParams["responseFormat"],
  ): Record<string, unknown> {
    const cfg: Record<string, unknown> = {};
    if (options?.temperature !== undefined) cfg.temperature = options.temperature;
    if (options?.topP !== undefined) cfg.topP = options.topP;
    if (options?.topK !== undefined) cfg.topK = options.topK;
    if (options?.maxTokens !== undefined) cfg.maxOutputTokens = options.maxTokens;
    if (options?.stop !== undefined) cfg.stopSequences = options.stop;
    if (responseFormat?.type === "json_schema") {
      cfg.responseMimeType = "application/json";
      cfg.responseSchema = responseFormat.json_schema.schema;
    }
    return cfg;
  }

  private _parseArgs(args: string): Record<string, unknown> {
    if (!args) return {};
    try {
      return JSON.parse(args) as Record<string, unknown>;
    } catch {
      return {};
    }
  }

  private _toUsage(raw: GeminiUsage | undefined): Usage {
    const promptTokens = raw?.promptTokenCount ?? 0;
    const completionTokens = raw?.candidatesTokenCount ?? 0;
    const cacheHit = raw?.cachedContentTokenCount ?? 0;
    const cacheMiss = Math.max(0, promptTokens - cacheHit);

    return {
      promptTokens,
      completionTokens,
      caching: {
        hitTokens: cacheHit,
        missTokens: cacheMiss,
        hitRate: cacheHit + cacheMiss > 0 ? cacheHit / (cacheHit + cacheMiss) : 0,
      },
    };
  }
}
