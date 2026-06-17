import type { ChatMessage, ToolDefinition, ToolSpec } from "./types.js";
import type {
  TurnResult,
  TurnChunk,
  ToolResult,
  SessionStats,
  SegmentTelemetry,
  HaloAgentOptions,
  StreamTextOptions,
  StreamTextResult,
  GenerateObjectOptions,
  GenerateObjectResult,
  AgentSnapshot,
} from "./session.js";
import type { ModelCallOptions } from "./model-adapter.js";
import type { HaloEvent, Observer } from "./events.js";
import type { CacheSegment } from "./cache-segment.js";
import { HaloAgentImpl } from "./session-impl.js";

/**
 * A cache-aware AI agent with automatic tool-call loop.
 *
 * Create one via `new HaloAgent(opts)` or `halo.agent(opts)`.
 * Each agent maintains a stable prefix (system prompt + tools + few-shots)
 * that enables prefix caching across turns.
 */
export class HaloAgent {
  private _impl: HaloAgentImpl;

  constructor(opts: HaloAgentOptions) {
    this._impl = new HaloAgentImpl(opts);
  }

  // ── Core ──

  /** Read-only agent statistics. Updated after every turn. */
  get stats(): Readonly<SessionStats> {
    return this._impl.stats;
  }

  /**
   * Subscribe to the typed {@link HaloEvent} observability stream (turns, cache,
   * cost, tools, …). Returns an unsubscribe function. This is the single spine
   * consumed by `@halo-sdk/otel`, `@halo-sdk/react`, and the gateway.
   */
  observe(fn: Observer): () => void {
    return this._impl.observe(fn);
  }

  /** Pull-based async iterator over future {@link HaloEvent}s. */
  events(): AsyncIterableIterator<HaloEvent> {
    return this._impl.events();
  }

  /**
   * Dry-run cache inspection (no model call): the assembled prefix/history,
   * cache anchors, breakpoint allocation, estimated cached-prefix tokens, and
   * static cache anti-pattern advice. Use before shipping to verify caching.
   */
  inspect(): ReturnType<HaloAgentImpl["inspect"]> {
    return this._impl.inspect();
  }

  /**
   * Per-cache-segment reuse telemetry. A segment whose `invalidations` keeps
   * pace with its `assembles` is busting the cache every turn — surfaces dead
   * RAG / memory blocks that re-fetch but never get reused.
   */
  segmentTelemetry(): SegmentTelemetry[] {
    return this._impl.segmentTelemetry();
  }

  /**
   * Generate a text response with automatic tool-call loop.
   * This is the primary entry point for non-streaming use-cases.
   */
  async generateText(
    input: string,
    opts?: Parameters<HaloAgentImpl["generateText"]>[1],
  ): Promise<TurnResult> {
    return this._impl.generateText(input, opts);
  }

  /** @deprecated Use `generateText()` instead. */
  async run(
    input: string,
    opts?: Parameters<HaloAgentImpl["generateText"]>[1],
  ): Promise<TurnResult> {
    return this._impl.generateText(input, opts);
  }

  /**
   * Send a single message. Tool calls are returned, NOT auto-executed.
   * Use `submitToolResult()` to feed results back manually.
   *
   * For automatic tool loops, use `generateText()` or `streamText()` instead.
   */

  /**
   * Send a message. Tool calls are returned, NOT automatically executed.
   * Use submitToolResult() to feed results back.
   */
  async send(input: string, options?: ModelCallOptions): Promise<TurnResult> {
    return this._impl.send(input, options);
  }

  /** Stream a message. */
  async *stream(input: string, options?: ModelCallOptions): AsyncGenerator<TurnChunk> {
    yield* this._impl.stream(input, options);
  }

  /**
   * Streaming entry with full tool-call loop and named callbacks.
   *
   * Accepts a string (plain input) or `ChatMessage[]` (AI SDK useChat integration).
   * Returns a `StreamTextResult` with multiple consumption paths.
   */
  streamText(input: string | ChatMessage[], opts?: StreamTextOptions): StreamTextResult {
    return this._impl.streamText(input, opts);
  }

  /**
   * Generate a structured object from a prompt.
   *
   * Accepts Zod schemas (compile-time type inference) or plain JSON Schema.
   * Schema is sent as `responseFormat` — does NOT enter StablePrefix.
   * Tools are suppressed for this call.
   */
  async generateObject<T = unknown>(
    input: string,
    opts: GenerateObjectOptions<unknown>,
  ): Promise<GenerateObjectResult<T>> {
    return this._impl.generateObject<T>(input, opts);
  }

  /**
   * Stream a progressively-built object from a prompt.
   *
   * Yields incremental partial objects as the JSON builds up.
   */
  streamObject<T = unknown>(
    input: string,
    opts: GenerateObjectOptions<unknown>,
  ): AsyncGenerator<T> {
    return this._impl.streamObject<T>(input, opts);
  }

  /** Submit a tool execution result. Triggers another model call. */
  async submitToolResult(result: ToolResult, options?: ModelCallOptions): Promise<TurnResult> {
    return this._impl.submitToolResult(result, options);
  }

  /**
   * Stream-compatible entry for AI SDK (useChat) integration.
   *
   * Accepts UIMessages from `useChat()`, hydrates prior history,
   * and streams the response. When tools with `execute` are present,
   * the full tool-call loop runs automatically via `run()`.
   */
  async *sdkStream(messages: { role: string; content: string }[]): AsyncGenerator<TurnChunk> {
    yield* this._impl.sdkStream(messages);
  }

  // ── Prefix ──

  /** Add a tool to the agent. Triggers cache miss for the NEXT turn only. */
  addTool(spec: ToolSpec): void;
  /** Add a named tool with an optional execute function. */
  addTool(name: string, def: ToolDefinition): void;
  addTool(specOrName: ToolSpec | string, def?: ToolDefinition): void {
    if (typeof specOrName === "string") {
      this._impl.addTool(specOrName, def!);
    } else {
      this._impl.addTool(specOrName);
    }
  }
  /** Remove a tool. Same cache-miss semantics. */
  removeTool(name: string): void {
    this._impl.removeTool(name);
  }
  /** Add a few-shot example. Same cache-miss semantics. */
  addFewShot(msg: ChatMessage): void {
    this._impl.addFewShot(msg);
  }
  /** Remove a few-shot example by index. */
  removeFewShot(index: number): boolean {
    return this._impl.removeFewShot(index);
  }

  // ── Keep-alive ──

  /**
   * Start a keep-alive timer that sends periodic pings to maintain
   * server-side KV cache warmth. Call stop() when the long-running
   * task is done.
   */
  keepAlive(intervalMs?: number): { stop: () => void };
  keepAlive(opts: { intervalMs?: number; skipIfActiveWithinMs?: number }): { stop: () => void };
  keepAlive(arg?: number | { intervalMs?: number; skipIfActiveWithinMs?: number }): {
    stop: () => void;
  } {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- forward to overloaded impl
    return this._impl.keepAlive(arg as any);
  }

  // ── Hydrate ──

  /** Restore conversation state from external history (e.g. previous API calls). */
  hydrate(messages: ChatMessage[]): void {
    this._impl.hydrate(messages);
  }

  /**
   * Capture a durable, JSON-serializable checkpoint (log + stats + prefix
   * fingerprint) for a long-running or crash-resumable loop.
   */
  snapshot(): AgentSnapshot {
    return this._impl.snapshot();
  }

  /** Restore from a {@link AgentSnapshot}; emits a cold-start cache:miss if the prefix changed. */
  restore(snapshot: AgentSnapshot): void {
    this._impl.restore(snapshot);
  }

  /**
   * Resume from the durable `store` (WS-B4): load the write-ahead log, heal
   * tool-call pairing, and hydrate. Call on a fresh agent with the same
   * `storeKey` before the first turn. Throws if no `store` was configured.
   */
  async restoreFromStore(): Promise<void> {
    await this._impl.restoreFromStore();
  }

  /** Write a full checkpoint to the durable `store`. No-op if no store was configured. */
  async persistSnapshot(): Promise<void> {
    await this._impl.persistSnapshot();
  }

  /**
   * Register cache-aware context segments (RAG blocks, long-term memory,
   * conversation milestones). They are assembled most-stable-first, before the
   * volatile history tail, so their tokens stay inside the cached prefix.
   * Used by `@halo-sdk/rag` and `@halo-sdk/memory`.
   */
  setContextSegments(segments: CacheSegment[]): void {
    this._impl.setContextSegments(segments);
  }

  // ── Lifecycle ──

  /** Clear conversation history without changing the prefix. */
  clearLog(): void {
    this._impl.clearLog();
  }
  /** Change the system prompt. Triggers cache miss. */
  setSystem(system: string): void {
    this._impl.setSystem(system);
  }
}
