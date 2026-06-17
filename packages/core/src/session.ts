import type { ChatMessage, ToolCall, ToolDefinition, ToolSpec, Usage } from "./types.js";
import type { ContextStrategy, RepairStrategy } from "./strategies.js";
import type { ModelAdapter, ModelCallOptions } from "./model-adapter.js";
import type { Sandbox } from "./sandbox.js";
import type { StateStore } from "./state-store.js";

// ── Turn result ──

export interface TurnResult {
  content: string;
  toolCalls: ToolCall[];
  usage: Usage;
  /** Reasoning/thinking emitted by the model this turn, if any (e.g. Anthropic extended thinking). */
  reasoning?: { text: string; signature?: string };
}

// ── Tool result ──

export interface ToolResult {
  toolCallId: string;
  output: string;
  isError?: boolean;
}

// ── Streaming chunk ──

export type TurnChunk =
  | { type: "text-delta"; delta: string }
  | { type: "reasoning-delta"; delta: string }
  | { type: "reasoning-done"; text: string; signature?: string }
  | { type: "tool-call-delta"; index: number; name?: string; argumentsDelta?: string }
  | { type: "tool-call-ready"; index: number; call: ToolCall }
  | { type: "done"; usage: Usage };

// ── Events ──

export type AgentEvent = "cache:miss" | "context:truncated" | "repair:applied";

// ── Cache diagnostics ──

export interface CacheMissReason {
  type:
    | "cold-start"
    | "system-changed"
    | "tools-changed"
    | "fewshots-changed"
    | "context-changed"
    | "truncation-induced"
    | "unknown";
  detail: string;
  added?: string[];
  removed?: string[];
}

export interface PricingSnapshot {
  recordedAt: number;
  inputPricePer1k: number;
  cachedInputPricePer1k: number;
}

export interface SessionStats {
  turns: number;

  totalPromptTokens: number;
  totalCompletionTokens: number;

  caching?: {
    totalCacheHitTokens: number;
    totalCacheMissTokens: number;
    /** Cumulative tokens written to the cache (billed at the write premium). */
    totalCacheWriteTokens: number;
    cacheHitRate: number;
    /** Net of the cache-write premium — can go negative below the break-even reuse count. */
    estimatedSavingsUsd: number | null;
  };

  pricingSnapshot: PricingSnapshot;

  recentDiagnostics: CacheMissReason[];
}

/** Per-cache-segment reuse telemetry (WS3.5e). */
export interface SegmentTelemetry {
  id: string;
  kind: string;
  /** Times this segment was included in an assembled prompt. */
  assembles: number;
  /** Times this segment's fingerprint changed (busting the cache below it). */
  invalidations: number;
}

// ── Human-in-the-loop (WS-HITL) ──

/**
 * An approver's decision for a pending tool call.
 *
 * - `approve` — run the tool as the model requested.
 * - `deny` — skip the tool; `reason` is recorded as the (error) tool result so
 *   the model can react. The loop continues, cache-safe (no model call during
 *   the pause keeps the prefix warm).
 * - `edit` — run the tool with `arguments` substituted for the model's.
 */
export interface ToolApproval {
  action: "approve" | "deny" | "edit";
  /** For `edit`: replacement arguments (object or JSON string). */
  arguments?: string | Record<string, unknown>;
  /** For `deny`: message recorded as the tool result. */
  reason?: string;
}

// ── Durable snapshot (WS-LOOP) ──

/**
 * A serializable checkpoint of agent state for durable, resumable loops.
 *
 * Captures the conversation log, cumulative stats, and the **prefix
 * fingerprint** — on restore the runtime compares the fingerprint to the live
 * prefix to know whether the server-side cache is still valid (warm resume) or
 * was invalidated (one cold start). JSON-serializable for any store.
 */
export interface AgentSnapshot {
  version: 1;
  messages: ChatMessage[];
  prefixFingerprint: string;
  stats: {
    turns: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
  };
}

// ── Model configuration ──

export type { ModelCallOptions } from "./model-adapter.js";

/** Agent-level model defaults. Does NOT enter StablePrefix — safe to change without cache miss. */
export interface ModelConfig extends ModelCallOptions {}

// ── Session options ──

// ── Skills ──

/** Metadata extracted from a SKILL.md file. */
export interface SkillMetadata {
  name: string;
  description: string;
  /** Absolute path to the skill directory (for reading SKILL.md body). */
  path: string;
  /**
   * Modalities this skill requires of the model (declared in frontmatter as
   * `modalities: vision, file`). The engine can refuse to load a skill the
   * active adapter can't satisfy. WS-SKILLS.
   */
  modalities?: ("vision" | "audio" | "file")[];
  /**
   * Whether actions taken by this skill should require human approval
   * (frontmatter `requires_approval: true`) — pairs with the WS-HITL
   * `approveToolCall` gate for dangerous skills.
   */
  requiresApproval?: boolean;
}

// ── Session options ──

export interface HaloAgentOptions {
  adapter: ModelAdapter;

  /**
   * Prefix messages. All messages go into StablePrefix in order.
   * The first `role: "system"` message defines the system prompt;
   * remaining messages act as few-shot examples.
   *
   * Mutually exclusive with `system` / `fewShots`.
   */
  messages?: ChatMessage[];

  /** @deprecated Use `messages: [{ role: "system", content: "..." }]` instead. */
  system?: string;

  /**
   * Tools available to the model.
   *
   * Accepts either a flat array of `ToolSpec` objects (backward-compatible),
   * or a named record of `ToolDefinition` objects. When `ToolDefinition`
   * includes `execute`, the `run()` method calls it automatically —
   * no `onToolCall` callback needed.
   */
  tools?: ToolSpec[] | Record<string, ToolDefinition<Record<string, unknown>>>;

  /** @deprecated Use `messages` with `role: "user"` / `role: "assistant"` entries instead. */
  fewShots?: ChatMessage[];

  /** Agent-level model defaults. Does not enter StablePrefix — safe to change without cache miss. */
  model?: ModelConfig;

  /**
   * Agent Skills (agentskills.io spec).
   * Name + description enter StablePrefix (system prompt).
   * Runtime: a `loadSkill` tool is auto-registered.
   */
  skills?: SkillMetadata[];

  /**
   * Sandbox for file operations and command execution.
   * Does NOT enter StablePrefix — safe to change without cache miss.
   */
  sandbox?: Sandbox;

  context?: ContextStrategy;
  repair?: RepairStrategy;

  /**
   * Durable backend for a resumable loop (WS-B4). When set, each turn's messages
   * are appended to the store (crash-safe write-ahead log); call
   * `restoreFromStore()` on a fresh agent to resume. Pair with `storeKey` to hold
   * many conversations in one store.
   */
  store?: StateStore;
  /** Key under which this agent's state is persisted. Default `"default"`. */
  storeKey?: string;

  on?: (event: AgentEvent, payload: unknown) => void;
}

// ── StreamText ──

/** Named callbacks for streamText(). */
export interface StreamTextCallbacks {
  onChunk?: (event: { chunk: TurnChunk }) => void;
  onStepFinish?: (event: {
    text: string;
    toolCalls: ToolCall[];
    usage: Usage;
    step: number;
  }) => void;
  onFinish?: (event: { text: string; usage: Usage; steps: number; toolCalls: ToolCall[] }) => void;
  onError?: (error: Error) => void;
}

export interface StreamTextOptions extends ModelCallOptions, StreamTextCallbacks {
  maxSteps?: number;
  onToolCall?: (call: ToolCall) => Promise<ToolResult>;
}

// ── Object generation ──

export interface GenerateObjectOptions<TSchema = Record<string, unknown>> {
  schema: TSchema;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  seed?: number;
}

export interface GenerateObjectResult<T = unknown> {
  object: T;
  usage: Usage;
}

// ── StreamText ──

export interface StreamTextResult {
  toDataStream(opts?: { headers?: Record<string, string> }): Response;
  toReadableStream(): ReadableStream<Uint8Array>;
  toAsyncIterable(): AsyncIterable<TurnChunk>;
  text: Promise<string>;
  usage: Promise<Usage>;

  on(event: "text-delta", fn: (payload: TurnChunk & { type: "text-delta" }) => void): () => void;
  on(
    event: "tool-call-delta",
    fn: (payload: TurnChunk & { type: "tool-call-delta" }) => void,
  ): () => void;
  on(
    event: "tool-call-ready",
    fn: (payload: TurnChunk & { type: "tool-call-ready" }) => void,
  ): () => void;
  on(event: "done", fn: (payload: TurnChunk & { type: "done" }) => void): () => void;
}
