import {
  allocateBreakpoints,
  estimateTokens,
  textOf,
  type CacheAnchorEntry,
  type ChatMessage,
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

// ── Anthropic wire types ──

type CacheControl = { type: "ephemeral" };

interface AnthropicTextBlock {
  type: "text";
  text: string;
  cache_control?: CacheControl;
}
interface AnthropicImageBlock {
  type: "image";
  source: { type: "base64"; media_type: string; data: string } | { type: "url"; url: string };
  cache_control?: CacheControl;
}
interface AnthropicToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
  cache_control?: CacheControl;
}
interface AnthropicToolResultBlock {
  type: "tool_result";
  tool_use_id: string;
  content: string;
  is_error?: boolean;
  cache_control?: CacheControl;
}
interface AnthropicThinkingBlock {
  type: "thinking";
  thinking: string;
  signature?: string;
  cache_control?: CacheControl;
}
type AnthropicBlock =
  | AnthropicTextBlock
  | AnthropicImageBlock
  | AnthropicToolUseBlock
  | AnthropicToolResultBlock
  | AnthropicThinkingBlock;

interface AnthropicMessage {
  role: "user" | "assistant";
  content: AnthropicBlock[];
}

interface AnthropicTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  cache_control?: CacheControl;
}

interface AnthropicUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

interface AnthropicChatResponse {
  content?: (
    | { type: "text"; text: string }
    | {
        type: "tool_use";
        id: string;
        name: string;
        input: Record<string, unknown>;
      }
    | { type: "thinking"; thinking: string; signature?: string }
  )[];
  usage?: AnthropicUsage;
}

export interface AnthropicAdapterOptions {
  apiKey: string;
  /** Defaults to `claude-opus-4-8`. */
  model?: string;
  /** Defaults to `https://api.anthropic.com/v1`. */
  baseUrl?: string;
  /** `anthropic-version` header. Defaults to `2023-06-01`. */
  apiVersion?: string;
  /** Required when `options.maxTokens` is not set. Defaults to 4096. */
  defaultMaxTokens?: number;
  /**
   * Enable extended thinking. When set, the adapter sends
   * `thinking: { type: "enabled", budget_tokens }` and surfaces reasoning
   * deltas/blocks. Reasoning content is persisted and echoed back automatically.
   */
  thinking?: { budgetTokens: number };
  pricing?: PricingInfo;
}

/** Claude Opus pricing (USD per 1K tokens). Override via `pricing`. */
const DEFAULT_PRICING: PricingInfo = {
  inputPricePer1k: 0.015,
  cachedInputPricePer1k: 0.0015,
  // Anthropic charges a 1.25× premium to write a prefix into the cache.
  cacheWritePricePer1k: 0.01875,
};

/**
 * Adapter for the Anthropic Messages API.
 *
 * Anthropic caches **explicitly**: callers declare up to 4 `cache_control`
 * breakpoints and the provider caches cumulatively to each one. This adapter is
 * the first real consumer of {@link allocateBreakpoints} — it places breakpoints
 * on the most-stable regions first (tools, then system) and then honors any
 * in-history {@link CacheAnchorEntry}s (RAG / memory / milestone segments)
 * within the remaining budget.
 *
 * Usage maps Anthropic's split counters onto Halo's hit/miss model:
 * `cache_read_input_tokens` → hits; `input_tokens + cache_creation_input_tokens`
 * → misses (a cache write is a miss that also pays the write premium).
 */
export class AnthropicAdapter implements ModelAdapter {
  readonly modelId: string;
  readonly contextWindow = 200_000;
  readonly capabilities: ModelCapabilities = {
    toolUse: true,
    streaming: true,
    structuredOutput: false,
    vision: true,
    reasoning: true,
    caching: { mode: "explicit", maxBreakpoints: 4, minTokensPerBreakpoint: 1024 },
  };
  readonly pricing: PricingInfo;

  private readonly _apiKey: string;
  private readonly _baseUrl: string;
  private readonly _apiVersion: string;
  private readonly _defaultMaxTokens: number;
  private readonly _thinking: { budgetTokens: number } | undefined;

  constructor(opts: AnthropicAdapterOptions) {
    this._apiKey = opts.apiKey;
    this.modelId = opts.model ?? "claude-opus-4-8";
    this._baseUrl = (opts.baseUrl ?? "https://api.anthropic.com/v1").replace(/\/+$/, "");
    this._apiVersion = opts.apiVersion ?? "2023-06-01";
    this._defaultMaxTokens = opts.defaultMaxTokens ?? 4096;
    this._thinking = opts.thinking;
    this.pricing = opts.pricing ?? DEFAULT_PRICING;
  }

  async chat(params: ChatParams): Promise<{
    content: string;
    toolCalls: ToolCall[];
    usage: Usage;
    reasoning?: { text: string; signature?: string };
  }> {
    const body = this._buildBody(params, false);
    const resp = await fetch(`${this._baseUrl}/messages`, {
      method: "POST",
      headers: this._buildHeaders(),
      body: JSON.stringify(body),
    });

    if (!resp.ok) {
      throw new Error(`Anthropic ${resp.status}: ${await resp.text()}`);
    }

    const data = (await resp.json()) as AnthropicChatResponse;

    let content = "";
    let reasoning: { text: string; signature?: string } | undefined;
    const toolCalls: ToolCall[] = [];
    for (const block of data.content ?? []) {
      if (block.type === "text") {
        content += block.text;
      } else if (block.type === "thinking") {
        reasoning = { text: block.thinking, signature: block.signature };
      } else if (block.type === "tool_use") {
        toolCalls.push({
          id: block.id,
          type: "function",
          function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) },
        });
      }
    }

    return { content, toolCalls, usage: this._toUsage(data.usage), reasoning };
  }

  async *stream(params: ChatParams): AsyncGenerator<TurnChunk> {
    const body = this._buildBody(params, true);
    const resp = await fetch(`${this._baseUrl}/messages`, {
      method: "POST",
      headers: { ...this._buildHeaders(), Accept: "text/event-stream" },
      body: JSON.stringify(body),
    });

    if (!resp.ok || !resp.body) {
      throw new Error(`Anthropic ${resp.status}: ${await resp.text().catch(() => "")}`);
    }

    const tcBuilder = new Map<number, { id: string; name: string; arguments: string }>();
    let inputUsage: AnthropicUsage = {};
    let outputTokens = 0;
    let thinkingIndex: number | null = null;
    let thinkingText = "";
    let thinkingSig: string | undefined;

    for await (const data of readSSE(resp.body)) {
      let evt: {
        type?: string;
        index?: number;
        message?: { usage?: AnthropicUsage };
        content_block?: { type?: string; id?: string; name?: string };
        delta?: {
          type?: string;
          text?: string;
          partial_json?: string;
          thinking?: string;
          signature?: string;
        };
        usage?: AnthropicUsage;
      };
      try {
        evt = JSON.parse(data);
      } catch {
        continue;
      }

      switch (evt.type) {
        case "message_start":
          if (evt.message?.usage) inputUsage = evt.message.usage;
          break;
        case "content_block_start":
          if (evt.content_block?.type === "tool_use" && typeof evt.index === "number") {
            tcBuilder.set(evt.index, {
              id: evt.content_block.id ?? `call_${evt.index}`,
              name: evt.content_block.name ?? "",
              arguments: "",
            });
          } else if (evt.content_block?.type === "thinking" && typeof evt.index === "number") {
            thinkingIndex = evt.index;
            thinkingText = "";
            thinkingSig = undefined;
          }
          break;
        case "content_block_delta": {
          if (evt.delta?.type === "text_delta" && evt.delta.text) {
            yield { type: "text-delta", delta: evt.delta.text };
          } else if (evt.delta?.type === "thinking_delta" && evt.delta.thinking) {
            thinkingText += evt.delta.thinking;
            yield { type: "reasoning-delta", delta: evt.delta.thinking };
          } else if (evt.delta?.type === "signature_delta" && evt.delta.signature) {
            thinkingSig = (thinkingSig ?? "") + evt.delta.signature;
          } else if (evt.delta?.type === "input_json_delta" && typeof evt.index === "number") {
            const tc = tcBuilder.get(evt.index);
            if (tc) {
              const frag = evt.delta.partial_json ?? "";
              tc.arguments += frag;
              yield {
                type: "tool-call-delta",
                index: evt.index,
                name: tc.name,
                argumentsDelta: frag,
              };
            }
          }
          break;
        }
        case "content_block_stop":
          if (thinkingIndex !== null && evt.index === thinkingIndex) {
            yield { type: "reasoning-done", text: thinkingText, signature: thinkingSig };
            thinkingIndex = null;
          }
          break;
        case "message_delta":
          if (evt.usage?.output_tokens !== undefined) outputTokens = evt.usage.output_tokens;
          break;
        case "message_stop": {
          for (const [index, tc] of tcBuilder) {
            if (tc.name) {
              yield {
                type: "tool-call-ready",
                index,
                call: {
                  id: tc.id,
                  type: "function",
                  function: { name: tc.name, arguments: tc.arguments },
                },
              };
            }
          }
          tcBuilder.clear();
          yield {
            type: "done",
            usage: this._toUsage({ ...inputUsage, output_tokens: outputTokens }),
          };
          return;
        }
      }
    }

    // Stream closed without an explicit message_stop.
    for (const [index, tc] of tcBuilder) {
      if (tc.name) {
        yield {
          type: "tool-call-ready",
          index,
          call: {
            id: tc.id,
            type: "function",
            function: { name: tc.name, arguments: tc.arguments },
          },
        };
      }
    }
  }

  // ── internals ──

  private _buildBody(params: ChatParams, stream: boolean): Record<string, unknown> {
    const { prefix, history, tools, options } = params;
    const combined = [...prefix, ...history];

    const systemBlocks: AnthropicTextBlock[] = [];
    const messages: AnthropicMessage[] = [];
    const messageOrigin: number[] = [];

    for (let i = 0; i < combined.length; i++) {
      const m = combined[i]!;
      if (m.role === "system") {
        for (const block of this._toBlocks(m.content)) {
          if (block.type === "text") systemBlocks.push(block);
        }
        continue;
      }
      if (m.role === "tool") {
        messages.push({
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: m.tool_call_id ?? "", content: textOf(m.content) },
          ],
        });
        messageOrigin.push(i);
        continue;
      }
      if (m.role === "assistant") {
        const blocks = this._toBlocks(m.content);
        if (m.tool_calls) {
          for (const tc of m.tool_calls) {
            blocks.push({
              type: "tool_use",
              id: tc.id,
              name: tc.function.name,
              input: this._parseArgs(tc.function.arguments),
            });
          }
        }
        messages.push({ role: "assistant", content: blocks });
        messageOrigin.push(i);
        continue;
      }
      // user
      messages.push({ role: "user", content: this._toBlocks(m.content) });
      messageOrigin.push(i);
    }

    const anthropicTools = this._toTools(tools);
    this._placeBreakpoints(
      combined,
      systemBlocks,
      messages,
      messageOrigin,
      anthropicTools,
      params.cacheAnchors,
    );

    const body: Record<string, unknown> = {
      model: this.modelId,
      max_tokens: options?.maxTokens ?? this._defaultMaxTokens,
      messages,
      stream,
    };
    if (systemBlocks.length) body.system = systemBlocks;
    if (anthropicTools.length) body.tools = anthropicTools;
    if (this._thinking) {
      body.thinking = { type: "enabled", budget_tokens: this._thinking.budgetTokens };
    }
    this._applyOptions(body, options);
    return body;
  }

  /**
   * Place ≤`maxBreakpoints` cache_control markers, most-stable-first: tools,
   * then system, then any in-history anchors (resolved by the shared allocator)
   * within the remaining budget.
   */
  private _placeBreakpoints(
    combined: ChatMessage[],
    systemBlocks: AnthropicTextBlock[],
    messages: AnthropicMessage[],
    messageOrigin: number[],
    tools: AnthropicTool[],
    anchors: CacheAnchorEntry[] | undefined,
  ): void {
    const max = this.capabilities.caching.maxBreakpoints ?? 4;
    let budget = max;

    if (tools.length && budget > 0) {
      tools[tools.length - 1]!.cache_control = { type: "ephemeral" };
      budget--;
    }
    if (systemBlocks.length && budget > 0) {
      systemBlocks[systemBlocks.length - 1]!.cache_control = { type: "ephemeral" };
      budget--;
    }
    if (budget <= 0 || !anchors?.length) return;

    // Cumulative token count up to (and including) each combined-stream index.
    const prefixSum: number[] = [];
    let running = 0;
    for (let i = 0; i < combined.length; i++) {
      running += estimateTokens(combined[i]!.content);
      prefixSum[i] = running;
    }
    const tokenCountUpTo = (idx: number): number => prefixSum[idx] ?? 0;

    // system/tools are already handled above — only consider in-history anchors.
    const historyAnchors = anchors.filter(
      (a) => a.anchor.kind !== "system" && a.anchor.kind !== "tools",
    );
    const chosen = allocateBreakpoints(
      historyAnchors,
      { ...this.capabilities.caching, maxBreakpoints: budget },
      tokenCountUpTo,
    );

    for (const combinedIdx of chosen) {
      const msgPos = messageOrigin.indexOf(combinedIdx);
      if (msgPos === -1) continue;
      const blocks = messages[msgPos]!.content;
      if (blocks.length) blocks[blocks.length - 1]!.cache_control = { type: "ephemeral" };
    }
  }

  private _toBlocks(content: string | ContentPart[]): AnthropicBlock[] {
    if (typeof content === "string") {
      return content.length > 0 ? [{ type: "text", text: content }] : [];
    }
    const out: AnthropicBlock[] = [];
    for (const part of content) {
      switch (part.type) {
        case "text":
          if (part.text) out.push({ type: "text", text: part.text });
          break;
        case "image": {
          const resolved = imageBase64(part.image, part.mimeType);
          out.push({
            type: "image",
            source:
              "url" in resolved
                ? { type: "url", url: resolved.url }
                : { type: "base64", media_type: resolved.mediaType, data: resolved.data },
          });
          break;
        }
        case "tool_result": {
          const text = textOf(part.output);
          if (text) out.push({ type: "text", text });
          break;
        }
        case "reasoning":
          // Echo thinking back (signature required by the API on continuation).
          // Thinking must precede text/tool_use; callers persist it first.
          if (part.text)
            out.push({ type: "thinking", thinking: part.text, signature: part.signature });
          break;
      }
    }
    return out;
  }

  private _toTools(tools: ToolSpec[] | undefined): AnthropicTool[] {
    if (!tools?.length) return [];
    return tools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
      input_schema: t.function.parameters,
    }));
  }

  private _parseArgs(args: string): Record<string, unknown> {
    if (!args) return {};
    try {
      return JSON.parse(args) as Record<string, unknown>;
    } catch {
      return {};
    }
  }

  private _toUsage(raw: AnthropicUsage | undefined): Usage {
    const inputTokens = raw?.input_tokens ?? 0;
    const completionTokens = raw?.output_tokens ?? 0;
    const cacheRead = raw?.cache_read_input_tokens ?? 0;
    const cacheCreate = raw?.cache_creation_input_tokens ?? 0;

    // Anthropic's input_tokens excludes cached tokens; total prompt is the sum.
    const promptTokens = inputTokens + cacheRead + cacheCreate;
    const hitTokens = cacheRead;
    const missTokens = inputTokens + cacheCreate;

    return {
      promptTokens,
      completionTokens,
      caching: {
        hitTokens,
        missTokens,
        hitRate: hitTokens + missTokens > 0 ? hitTokens / (hitTokens + missTokens) : 0,
        writeTokens: cacheCreate,
      },
    };
  }

  private _buildHeaders(): Record<string, string> {
    return {
      "x-api-key": this._apiKey,
      "anthropic-version": this._apiVersion,
      "Content-Type": "application/json",
    };
  }

  private _applyOptions(
    body: Record<string, unknown>,
    options: ModelCallOptions | undefined,
  ): void {
    if (!options) return;
    if (options.temperature !== undefined) body.temperature = options.temperature;
    if (options.topP !== undefined) body.top_p = options.topP;
    if (options.topK !== undefined) body.top_k = options.topK;
    if (options.seed !== undefined) body.seed = options.seed;
    if (options.stop !== undefined) body.stop_sequences = options.stop;
  }
}
