import type { ChatMessage, ToolCall, ToolSpec, Usage, ResponseFormat } from "./types.js";
import type { TurnChunk } from "./session.js";

/**
 * How a provider exposes prompt caching.
 *
 * - `none` — no caching support; cache anchors are ignored.
 * - `implicit` — the provider caches by matching the request prefix automatically
 *   (DeepSeek, OpenAI, Gemini). Cache anchors are NOT sent on the wire; they are
 *   used only for miss attribution and observability.
 * - `explicit` — the provider requires breakpoints to be declared in the request
 *   (Anthropic `cache_control`). Anchors are resolved to ≤`maxBreakpoints` points
 *   by {@link allocateBreakpoints}.
 */
export interface CachingProfile {
  mode: "none" | "implicit" | "explicit";
  /** explicit only: hard cap on cache breakpoints (e.g. Anthropic = 4). */
  maxBreakpoints?: number;
  /** explicit only: minimum cumulative prefix tokens before a breakpoint is worthwhile. */
  minTokensPerBreakpoint?: number;
  /** TTL tiers the provider supports for cached prefixes. */
  ttls?: ("short" | "long")[];
}

export interface ModelCapabilities {
  toolUse: boolean;
  streaming: boolean;
  /**
   * Whether the model supports `response_format` (structured JSON output).
   * Defaults to `false` when absent — `generateObject()` will throw a clear error.
   * Set to `true` for adapters whose providers support structured output (e.g. OpenAI, Gemini).
   */
  structuredOutput?: boolean;
  /** Whether the model accepts image content parts (vision). */
  vision?: boolean;
  /** Whether the model emits reasoning/thinking content. */
  reasoning?: boolean;
  /** How the provider caches prompt prefixes. Drives breakpoint allocation + diagnostics. */
  caching: CachingProfile;
}

/**
 * A logical cache boundary the framework wants honored. Anchors travel alongside
 * the message stream; each adapter consumes them according to its
 * {@link CachingProfile} (implicit adapters ignore them on the wire).
 */
export interface CacheAnchor {
  /** Stable identity for diagnostics + miss attribution. */
  id: string;
  /** Why this anchor exists — drives breakpoint ranking + observability. */
  kind: "system" | "tools" | "fewshots" | "rag" | "memory" | "milestone";
  /** Retention hint for explicit providers (e.g. Anthropic ttl 5m vs 1h). */
  ttl?: "short" | "long";
  /** Fingerprint of everything up to and including this anchor (cache-key identity). */
  fingerprint: string;
}

/** An anchor positioned at an index into the concatenated `[...prefix, ...history]` stream. */
export interface CacheAnchorEntry {
  messageIndex: number;
  anchor: CacheAnchor;
}

/** Pricing information for cost-tracking. Exposed by adapters that support caching. */
export interface PricingInfo {
  inputPricePer1k: number;
  cachedInputPricePer1k: number;
  /**
   * Price per 1k tokens to *write* a prefix into the cache. Explicit providers
   * charge a premium (Anthropic ≈ 1.25× input). When omitted, cache writes are
   * assumed free (implicit providers), so savings are gross == net.
   */
  cacheWritePricePer1k?: number;
}

/** Per-request model parameters. Overrides agent-level defaults. */
export interface ModelCallOptions {
  temperature?: number;
  topP?: number;
  topK?: number;
  maxTokens?: number;
  seed?: number;
  stop?: string[];
}

export { type ResponseFormat } from "./types.js";

export interface ChatParams {
  prefix: ChatMessage[];
  history: ChatMessage[];
  tools?: ToolSpec[];
  /**
   * Cache boundaries in document order, indexed into the concatenated
   * `[...prefix, ...history]` stream. Implicit-caching adapters ignore these on
   * the wire; explicit adapters resolve them to breakpoints.
   */
  cacheAnchors?: CacheAnchorEntry[];
  responseFormat?: ResponseFormat;
  options?: ModelCallOptions;
}

export interface ModelAdapter {
  /**
   * Send a chat request with separated stable prefix and dynamic history.
   *
   * `reasoning` is present only for providers that emit thinking content
   * (e.g. Anthropic extended thinking); it must be persisted and echoed back on
   * the next turn or the provider rejects the continuation.
   */
  chat(params: ChatParams): Promise<{
    content: string;
    toolCalls: ToolCall[];
    usage: Usage;
    reasoning?: { text: string; signature?: string };
  }>;

  /** Stream variant with the same prefix/history separation. */
  stream(params: ChatParams): AsyncGenerator<TurnChunk>;

  readonly modelId: string;
  readonly contextWindow: number;
  readonly capabilities: ModelCapabilities;

  /**
   * Pricing data for cache-savings estimation.
   * Omit if the provider doesn't support caching — savings will be `null`.
   */
  readonly pricing?: PricingInfo;

  /**
   * Optional: provider-specific cache keep-alive.
   * The session falls back to a periodic ping (sending prefix + "ping" message)
   * when this is not implemented.
   */
  keepAlive?(prefix: ChatMessage[]): { stop: () => void };
}
