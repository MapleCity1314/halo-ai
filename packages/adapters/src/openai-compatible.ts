import {
  textOf,
  type ChatMessage,
  type ChatParams,
  type ContentPart,
  type ModelAdapter,
  type ModelCallOptions,
  type ModelCapabilities,
  type PricingInfo,
  type ToolCall,
  type TurnChunk,
  type Usage,
} from "@halo-sdk/core";
import { imageUrl } from "./internal/images.js";
import { readSSE } from "./internal/sse.js";

// ── OpenAI-shaped wire types ──

interface OpenAITextPart {
  type: "text";
  text: string;
}
interface OpenAIImagePart {
  type: "image_url";
  image_url: { url: string };
}
type OpenAIContentPart = OpenAITextPart | OpenAIImagePart;

interface OpenAIUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  // Some OpenAI-compatible providers (DeepSeek-style) report these instead.
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
}

interface OpenAIChatResponse {
  choices?: { message?: { content?: string; tool_calls?: ToolCall[] } }[];
  usage?: OpenAIUsage;
}

interface OpenAIStreamChunk {
  choices?: {
    delta?: {
      content?: string;
      tool_calls?: {
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
  }[];
  usage?: OpenAIUsage;
}

/** Configuration for {@link OpenAICompatibleAdapter}. */
export interface OpenAICompatibleConfig {
  apiKey: string;
  /** Model id sent in the request body. */
  model: string;
  /** API root, e.g. `https://api.openai.com/v1`. A trailing slash is stripped. */
  baseUrl: string;
  /** Context window in tokens (used by context strategies). */
  contextWindow?: number;
  /** Capability flags. Caching defaults to `{ mode: "implicit" }`. */
  capabilities?: Partial<ModelCapabilities>;
  /** Pricing for cache-savings estimation. */
  pricing?: PricingInfo;
  /** Extra headers merged into every request (e.g. OpenAI org/project). */
  headers?: Record<string, string>;
}

/**
 * Adapter for any OpenAI Chat Completions–compatible endpoint.
 *
 * Handles the shared request shape (messages, tools, structured output,
 * streaming, content-parts → `image_url` vision) and prefix-cache usage
 * reporting. Concrete providers (OpenAI, generic gateways) configure the base
 * URL, model, capabilities, and pricing. The DeepSeek adapter is kept separate
 * as the reference implementation.
 */
export class OpenAICompatibleAdapter implements ModelAdapter {
  readonly modelId: string;
  readonly contextWindow: number;
  readonly capabilities: ModelCapabilities;
  readonly pricing?: PricingInfo;

  protected readonly _apiKey: string;
  protected readonly _baseUrl: string;
  protected readonly _headers: Record<string, string>;

  constructor(config: OpenAICompatibleConfig) {
    this._apiKey = config.apiKey;
    this.modelId = config.model;
    this._baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.contextWindow = config.contextWindow ?? 128_000;
    this._headers = config.headers ?? {};
    this.capabilities = {
      toolUse: config.capabilities?.toolUse ?? true,
      streaming: config.capabilities?.streaming ?? true,
      structuredOutput: config.capabilities?.structuredOutput ?? false,
      vision: config.capabilities?.vision ?? false,
      reasoning: config.capabilities?.reasoning ?? false,
      caching: config.capabilities?.caching ?? { mode: "implicit" },
    };
    if (config.pricing) this.pricing = config.pricing;
  }

  async chat(params: ChatParams): Promise<{
    content: string;
    toolCalls: ToolCall[];
    usage: Usage;
  }> {
    const body = this._buildBody(params, false);
    const resp = await fetch(`${this._baseUrl}/chat/completions`, {
      method: "POST",
      headers: this._buildHeaders(),
      body: JSON.stringify(body),
    });

    if (!resp.ok) {
      throw new Error(`${this._providerLabel()} ${resp.status}: ${await resp.text()}`);
    }

    const data = (await resp.json()) as OpenAIChatResponse;
    const choice = data.choices?.[0]?.message;

    return {
      content: choice?.content ?? "",
      toolCalls: choice?.tool_calls ?? [],
      usage: this._toUsage(data.usage),
    };
  }

  async *stream(params: ChatParams): AsyncGenerator<TurnChunk> {
    const body = this._buildBody(params, true);
    const resp = await fetch(`${this._baseUrl}/chat/completions`, {
      method: "POST",
      headers: { ...this._buildHeaders(), Accept: "text/event-stream" },
      body: JSON.stringify(body),
    });

    if (!resp.ok || !resp.body) {
      throw new Error(
        `${this._providerLabel()} ${resp.status}: ${await resp.text().catch(() => "")}`,
      );
    }

    const tcBuilder = new Map<number, { name: string; arguments: string; id: string }>();
    const flushToolCalls = function* (): Generator<TurnChunk> {
      for (const [index, tc] of tcBuilder) {
        if (tc.name) {
          yield {
            type: "tool-call-ready",
            index,
            call: {
              id: tc.id || `call_${index}`,
              type: "function",
              function: { name: tc.name, arguments: tc.arguments },
            },
          };
        }
      }
      tcBuilder.clear();
    };

    // Once a real usage frame has been emitted as `done`, the trailing `[DONE]`
    // must not emit a second zero-usage `done` — that would clobber the streamed
    // token counts (cache stats, cost, benchmarks read them).
    let usageEmitted = false;

    for await (const data of readSSE(resp.body)) {
      if (data === "[DONE]") {
        yield* flushToolCalls();
        if (!usageEmitted) {
          yield { type: "done", usage: { promptTokens: 0, completionTokens: 0 } };
        }
        return;
      }
      let json: OpenAIStreamChunk;
      try {
        json = JSON.parse(data) as OpenAIStreamChunk;
      } catch {
        continue; // skip malformed SSE frame
      }

      const delta = json.choices?.[0]?.delta;
      if (delta?.content) {
        yield { type: "text-delta", delta: String(delta.content) };
      }
      if (delta?.tool_calls) {
        for (let i = 0; i < delta.tool_calls.length; i++) {
          const tc = delta.tool_calls[i]!;
          const idx = typeof tc.index === "number" ? tc.index : i;
          const existing = tcBuilder.get(idx) ?? {
            name: "",
            arguments: "",
            id: tc.id ?? `call_${idx}`,
          };
          if (tc.function?.name) existing.name = String(tc.function.name);
          if (tc.function?.arguments) existing.arguments += String(tc.function.arguments);
          if (tc.id) existing.id = tc.id;
          tcBuilder.set(idx, existing);

          yield {
            type: "tool-call-delta",
            index: idx,
            name: tc.function ? String(tc.function.name ?? "") : undefined,
            argumentsDelta: tc.function ? String(tc.function.arguments ?? "") : undefined,
          };
        }
      }
      if (json.usage) {
        yield* flushToolCalls();
        usageEmitted = true;
        yield { type: "done", usage: this._toUsage(json.usage) };
      }
    }

    // Stream ended without an explicit usage chunk.
    yield* flushToolCalls();
  }

  // ── internals ──

  private _buildBody(params: ChatParams, stream: boolean): Record<string, unknown> {
    const { prefix, history, tools, responseFormat, options } = params;
    const messages = [...prefix, ...history].map((m) => this._toWireMessage(m));
    const body: Record<string, unknown> = { model: this.modelId, messages, stream };
    if (stream) body.stream_options = { include_usage: true };
    if (tools?.length) body.tools = tools;
    if (responseFormat) body.response_format = responseFormat;
    if (options) this._applyOptions(body, options);
    return body;
  }

  private _toWireMessage(m: ChatMessage): Record<string, unknown> {
    const wire: Record<string, unknown> = {
      role: m.role,
      content: this._toWireContent(m.content),
    };
    if (m.tool_calls) wire.tool_calls = m.tool_calls;
    if (m.tool_call_id) wire.tool_call_id = m.tool_call_id;
    if (m.name) wire.name = m.name;
    return wire;
  }

  /**
   * Convert content to the wire form. A plain string passes through unchanged
   * (byte-identical with the legacy text-only path); parts become an
   * OpenAI multimodal array. Reasoning parts are dropped from the request;
   * tool-result parts are flattened to text.
   */
  private _toWireContent(content: string | ContentPart[]): string | OpenAIContentPart[] {
    if (typeof content === "string") return content;

    const out: OpenAIContentPart[] = [];
    for (const part of content) {
      switch (part.type) {
        case "text":
          out.push({ type: "text", text: part.text });
          break;
        case "image":
          out.push({ type: "image_url", image_url: { url: imageUrl(part.image, part.mimeType) } });
          break;
        case "tool_result": {
          const text = textOf(part.output);
          if (text) out.push({ type: "text", text });
          break;
        }
        case "reasoning":
          break; // not echoed back on OpenAI-shaped requests
      }
    }
    // Degrade to a plain string when there is exactly one text part and nothing
    // else — keeps simple multimodal-less payloads identical to the string path.
    if (out.length === 1 && out[0]!.type === "text") return out[0]!.text;
    return out;
  }

  private _toUsage(raw: OpenAIUsage | undefined): Usage {
    const promptTokens = raw?.prompt_tokens ?? 0;
    const completionTokens = raw?.completion_tokens ?? 0;

    // Prefer the standard OpenAI field; fall back to DeepSeek-style fields.
    const cacheHit = raw?.prompt_tokens_details?.cached_tokens ?? raw?.prompt_cache_hit_tokens ?? 0;
    const cacheMiss = raw?.prompt_cache_miss_tokens ?? Math.max(0, promptTokens - cacheHit);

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

  private _buildHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this._apiKey}`,
      "Content-Type": "application/json",
      ...this._headers,
    };
  }

  private _applyOptions(body: Record<string, unknown>, options: ModelCallOptions): void {
    if (options.temperature !== undefined) body.temperature = options.temperature;
    if (options.topP !== undefined) body.top_p = options.topP;
    if (options.topK !== undefined) body.top_k = options.topK;
    if (options.maxTokens !== undefined) body.max_tokens = options.maxTokens;
    if (options.seed !== undefined) body.seed = options.seed;
    if (options.stop !== undefined) body.stop = options.stop;
  }

  /** Human-readable label for error messages. Overridden by subclasses. */
  protected _providerLabel(): string {
    return "OpenAI-compatible";
  }
}
