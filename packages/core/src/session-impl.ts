import { StablePrefix } from "./prefix.js";
import { MessageLog } from "./log.js";
import { normalizeTools, definitionToSpec } from "./tool-utils.js";
import { textOf, estimateTokens } from "./content.js";
import { PromptAssembler } from "./prompt-assembler.js";
import { EventBus, eventNow, type HaloEvent, type Observer } from "./events.js";
import { analyzePrefix, type CacheAdvice } from "./cache-advisor.js";
import { allocateBreakpoints } from "./breakpoint-allocator.js";
import { healMessages, type HealRepair } from "./heal.js";
import type { LoopGuard } from "./loop-guard.js";
import type { StateStore } from "./state-store.js";
import type { CacheSegment } from "./cache-segment.js";
import type {
  ChatMessage,
  ContentPart,
  ToolCall,
  ToolDefinition,
  ToolSpec,
  Usage,
  ResponseFormat,
} from "./types.js";
import type {
  TurnResult,
  TurnChunk,
  ToolResult,
  ToolApproval,
  AgentEvent,
  AgentSnapshot,
  CacheMissReason,
  SessionStats,
  SegmentTelemetry,
  HaloAgentOptions,
  ModelConfig,
  StreamTextOptions,
  StreamTextResult,
  GenerateObjectOptions,
  GenerateObjectResult,
} from "./session.js";
import type { ModelAdapter, ModelCallOptions, CacheAnchorEntry } from "./model-adapter.js";
import type { Sandbox, ToolContext } from "./sandbox.js";
import type { ContextStrategy, RepairStrategy } from "./strategies.js";

/** Internal implementation. Exported for testing only. */
export class HaloAgentImpl {
  private _adapter: ModelAdapter;
  private _prefix: StablePrefix;
  private _log: MessageLog;
  private _context: ContextStrategy | undefined;
  private _repair: RepairStrategy | undefined;
  private _listeners: Map<AgentEvent, Set<(event: AgentEvent, payload: unknown) => void>>;
  private _stats: SessionStats;
  private _keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private _toolExecutors: Map<string, (args: Record<string, unknown>) => string | Promise<string>>;
  private _modelDefaults: ModelConfig;
  private _sandbox: Sandbox | undefined;
  private _assembler = new PromptAssembler();
  private _contextSegments: CacheSegment[] = [];
  private _events = new EventBus();
  private _lastActivityAt = 0;
  private _segmentTelemetry = new Map<string, SegmentTelemetry>();
  private _store: StateStore | undefined;
  private _storeKey: string;
  private _persistedCount = 0;

  constructor(opts: HaloAgentOptions) {
    this._adapter = opts.adapter;
    this._modelDefaults = opts.model ?? {};
    this._sandbox = opts.sandbox;

    // Normalize tools: accept both ToolSpec[] and Record<string, ToolDefinition>.
    const { toolSpecs, executors } = normalizeTools(opts.tools);
    this._toolExecutors = executors;

    // Resolve system + fewShots: prefer `messages`, fall back to legacy fields.
    let system: string;
    let fewShots: ChatMessage[] = [];

    if (opts.messages && opts.system !== undefined) {
      throw new Error(
        "Cannot specify both `messages` and `system`. Use `messages` with a `role: 'system'` entry, or use `system` alone.",
      );
    }

    if (opts.messages) {
      const systemMsg = opts.messages.find((m) => m.role === "system");
      system = systemMsg ? textOf(systemMsg.content) : "";
      fewShots = opts.messages.filter((m) => m.role !== "system");
    } else {
      system = opts.system ?? "";
      fewShots = opts.fewShots ?? [];
    }

    // Inject skills metadata into system prompt (progressive disclosure).
    const skills = opts.skills;
    if (skills && skills.length > 0) {
      system = system
        ? `${system}\n\n## Available Skills\n${skills.map((s) => `- ${s.name}: ${s.description}`).join("\n")}`
        : `## Available Skills\n${skills.map((s) => `- ${s.name}: ${s.description}`).join("\n")}`;
    }

    this._prefix = new StablePrefix({
      system,
      tools: toolSpecs,
      fewShots,
    });

    // Auto-register `loadSkill` tool if skills are present.
    if (skills && skills.length > 0) {
      const reservedName = "loadSkill";
      if (this._toolExecutors.has(reservedName)) {
        throw new Error(
          `Reserved tool name "${reservedName}" conflicts with agent skills. Remove "${reservedName}" from your tools or pass an empty skills array.`,
        );
      }

      const loadSkillSpec: ToolSpec = {
        type: "function",
        function: {
          name: reservedName,
          description: "Load a skill to get specialized instructions for a specific task.",
          parameters: {
            type: "object",
            properties: {
              name: {
                type: "string",
                description: "The skill name to load (case-insensitive).",
              },
            },
            required: ["name"],
          },
        },
      };

      this._prefix.addTool(loadSkillSpec);

      // The execute function reads SKILL.md at runtime.
      this._toolExecutors.set(reservedName, async (args: Record<string, unknown>) => {
        const skillName = String(args.name ?? "").toLowerCase();
        const skill = skills.find((s) => s.name.toLowerCase() === skillName);
        if (!skill) {
          const available = skills.map((s) => s.name).join(", ");
          return `Skill "${skillName}" not found. Available: ${available}`;
        }
        try {
          const skillPath = `${skill.path}/SKILL.md`;
          let content: string;
          if (this._sandbox) {
            content = await this._sandbox.readFile(skillPath);
          } else {
            // @nodeOnly
            const { readFile } = await import("node:fs/promises");
            content = await readFile(skillPath, "utf-8");
          }
          return stripFrontmatter(content);
        } catch (err: unknown) {
          return `Failed to load skill "${skillName}": ${err instanceof Error ? err.message : String(err)}`;
        }
      });
    }
    this._log = new MessageLog();
    this._context = opts.context;
    this._repair = opts.repair;
    this._store = opts.store;
    this._storeKey = opts.storeKey ?? "default";
    this._listeners = new Map();

    // Register external listener if provided.
    if (opts.on) {
      for (const ev of ["cache:miss", "context:truncated", "repair:applied"] as AgentEvent[]) {
        this._listeners.set(ev, new Set());
        this._listeners.get(ev)!.add(opts.on);
      }
    }

    this._stats = {
      turns: 0,
      totalPromptTokens: 0,
      totalCompletionTokens: 0,
      pricingSnapshot: {
        recordedAt: Date.now(),
        inputPricePer1k: this._adapter.pricing?.inputPricePer1k ?? 0,
        cachedInputPricePer1k: this._adapter.pricing?.cachedInputPricePer1k ?? 0,
      },
      recentDiagnostics: [],
    };

    if (this._adapter.pricing) {
      this._stats.caching = {
        totalCacheHitTokens: 0,
        totalCacheMissTokens: 0,
        totalCacheWriteTokens: 0,
        cacheHitRate: 0,
        estimatedSavingsUsd: null,
      };
    }
  }

  // ── Core ──

  get stats(): Readonly<SessionStats> {
    return this._stats;
  }

  // ── Observability (S5 event spine) ──

  /** Subscribe to the typed {@link HaloEvent} stream. Returns an unsubscribe fn. */
  observe(fn: Observer): () => void {
    return this._events.observe(fn);
  }

  /** Pull-based async iterator over future events. */
  events(): AsyncIterableIterator<HaloEvent> {
    return this._events.events();
  }

  /** Internal: the event bus, for in-package emitters (gateway/loop adapters). */
  get eventBus(): EventBus {
    return this._events;
  }

  /**
   * Dry-run cache inspection — no model call. Returns the assembled prefix +
   * history, the cache anchors, the breakpoint allocation the explicit-caching
   * path would use, an estimated cached-prefix token count, and static cache
   * anti-pattern advice. Use it before shipping to see what will (and won't)
   * cache.
   */
  inspect(): {
    prefix: ChatMessage[];
    history: ChatMessage[];
    cacheAnchors: CacheAnchorEntry[];
    breakpoints: number[];
    cachedPrefixTokens: number;
    advice: CacheAdvice[];
  } {
    const { prefix, history, cacheAnchors } = this._assemble();
    const combined = [...prefix, ...history];

    const prefixSum: number[] = [];
    let running = 0;
    for (let i = 0; i < combined.length; i++) {
      running += estimateTokens(combined[i]!.content);
      prefixSum[i] = running;
    }
    const breakpoints = [
      ...allocateBreakpoints(
        cacheAnchors,
        this._adapter.capabilities.caching,
        (idx) => prefixSum[idx] ?? 0,
      ),
    ].sort((a, b) => a - b);

    const advice = analyzePrefix(this._prefix.toMessages(), this._prefix.tools());
    const cachedPrefixTokens = prefix.reduce((sum, m) => sum + estimateTokens(m.content), 0);

    return { prefix, history, cacheAnchors, breakpoints, cachedPrefixTokens, advice };
  }

  /** Estimated USD spend for one call, given adapter pricing (null if unknown). */
  private _computeCost(usage: Usage): number | null {
    const p = this._adapter.pricing;
    if (!p) return null;
    const cached = usage.caching?.hitTokens ?? 0;
    const uncached = Math.max(0, usage.promptTokens - cached);
    return (uncached / 1000) * p.inputPricePer1k + (cached / 1000) * p.cachedInputPricePer1k;
  }

  /** Emit the post-call observability events (cache, cost, turn:end). */
  private _emitTurnEnd(usage: Usage): void {
    this._lastActivityAt = eventNow();
    if (usage.caching) {
      this._events.emit({
        type: "cache:hit",
        ts: eventNow(),
        hitTokens: usage.caching.hitTokens,
        missTokens: usage.caching.missTokens,
        hitRate: usage.caching.hitRate,
      });
    }
    this._events.emit({
      type: "cost",
      ts: eventNow(),
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
      estimatedUsd: this._computeCost(usage),
    });
    this._events.emit({ type: "turn:end", ts: eventNow(), turn: this._stats.turns, usage });
  }

  async generateText(
    input: string,
    opts?: {
      maxSteps?: number;
      onToolCall?: (call: ToolCall) => Promise<ToolResult>;
      onStep?: (s: { step: number; content: string; toolCalls: ToolCall[] }) => void;
      /**
       * What to do when a tool throws (WS-LOOP fault tolerance):
       * `skip` (default) records the error as the tool result and continues the
       * loop (报错不中断); `abort` re-throws. Composes with `maxToolRetries`.
       */
      errorPolicy?: "skip" | "abort";
      /** Retry a throwing tool up to N times before applying the error policy. Default 0. */
      maxToolRetries?: number;
      /**
       * Human-in-the-loop gate (WS-HITL). Called before each tool runs; return
       * `approve`, `deny` (records the reason as the result), or `edit`
       * (substitute arguments). Cache-safe — the pause makes no model call.
       */
      approveToolCall?: (call: ToolCall) => ToolApproval | Promise<ToolApproval>;
      /**
       * Storm-breaker (WS-B1). Pass a {@link LoopGuard} to detect the model
       * repeating the same `(tool, args)` call and break the loop per its policy
       * (`reflect`/`skip`/`abort`). When `approveToolCall` is also set, a detected
       * loop is surfaced as a `loop:detected` event and routed to that gate.
       */
      loopGuard?: LoopGuard;
    } & ModelCallOptions,
  ): Promise<TurnResult> {
    const {
      maxSteps,
      onToolCall,
      onStep,
      errorPolicy,
      maxToolRetries,
      approveToolCall,
      loopGuard,
      ...callOptions
    } = opts ?? {};
    const policy = errorPolicy ?? "skip";
    const retries = maxToolRetries ?? 0;

    let step = 0;
    let result = await this.send(input, callOptions);

    while (result.toolCalls.length > 0 && step < (maxSteps ?? 10)) {
      step++;
      this._events.emit({ type: "loop:step", ts: eventNow(), step });

      for (const call of result.toolCalls) {
        this._events.emit({ type: "tool:call", ts: eventNow(), call });

        // Storm-breaker (WS-B1): detect the model repeating an identical call.
        if (loopGuard) {
          const verdict = loopGuard.record(call);
          if (verdict.storm) {
            this._events.emit({
              type: "loop:detected",
              ts: eventNow(),
              toolName: verdict.toolName,
              count: verdict.count,
              policy: loopGuard.policy,
            });
            // With a HITL gate present, let the human decide — fall through to it.
            if (!approveToolCall) {
              if (loopGuard.policy === "abort") {
                throw new Error(
                  `tool-call loop detected: '${verdict.toolName}' called ${verdict.count}× with identical arguments`,
                );
              }
              const note =
                loopGuard.policy === "reflect"
                  ? `LOOP DETECTED: '${verdict.toolName}' was called ${verdict.count} times with identical arguments. Stop repeating — try a different approach or give your final answer.`
                  : `SKIPPED: repeated call to '${verdict.toolName}' suppressed by the loop guard.`;
              this._events.emit({
                type: "tool:result",
                ts: eventNow(),
                toolCallId: call.id,
                output: note,
                isError: true,
              });
              this._log.append({ role: "tool", tool_call_id: call.id, content: note });
              continue;
            }
          }
        }

        const executor = this._toolExecutors.get(call.function.name);
        if (!executor && !onToolCall) {
          // No executor and no onToolCall — stop loop, return current result.
          return result;
        }

        // Human-in-the-loop gate (WS-HITL): approve / deny / edit before running.
        let effectiveCall = call;
        if (approveToolCall) {
          this._events.emit({ type: "hitl:pending", ts: eventNow(), call });
          const decision = await approveToolCall(call);
          this._events.emit({
            type: "hitl:resolved",
            ts: eventNow(),
            toolCallId: call.id,
            decision: decision.action,
          });
          if (decision.action === "deny") {
            const denyMsg = `DENIED: ${decision.reason ?? "tool call rejected by approver"}`;
            this._events.emit({
              type: "tool:result",
              ts: eventNow(),
              toolCallId: call.id,
              output: denyMsg,
              isError: true,
            });
            this._log.append({ role: "tool", tool_call_id: call.id, content: denyMsg });
            continue;
          }
          if (decision.action === "edit" && decision.arguments !== undefined) {
            const args =
              typeof decision.arguments === "string"
                ? decision.arguments
                : JSON.stringify(decision.arguments);
            effectiveCall = { ...call, function: { ...call.function, arguments: args } };
          }
        }

        let output: string;
        let isError = false;
        try {
          if (executor) {
            output = await this._withRetries(
              () => this._executeTool(effectiveCall, executor),
              retries,
            );
          } else {
            const r = await this._withRetries(() => onToolCall!(effectiveCall), retries);
            isError = r.isError ?? false;
            output = isError ? `ERROR: ${r.output}` : r.output;
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          this._events.emit({
            type: "tool:error",
            ts: eventNow(),
            toolCallId: call.id,
            error: msg,
          });
          this._events.emit({ type: "loop:error", ts: eventNow(), step, error: msg, policy });
          if (policy === "abort") throw err instanceof Error ? err : new Error(msg);
          // skip: record the failure and keep going.
          isError = true;
          output = `ERROR: ${msg}`;
        }

        this._events.emit({
          type: "tool:result",
          ts: eventNow(),
          toolCallId: call.id,
          output,
          isError,
        });
        this._log.append({
          role: "tool",
          tool_call_id: call.id,
          content: output,
          discardable: call.function.name === "loadSkill",
        });
      }

      onStep?.({ step, content: result.content, toolCalls: result.toolCalls });
      result = await this._callModel(callOptions);
    }

    return result;
  }

  /** Run `fn`, retrying up to `retries` times on throw before giving up. */
  private async _withRetries<T>(fn: () => Promise<T> | T, retries: number): Promise<T> {
    let lastErr: Error = new Error("tool failed");
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await fn();
      } catch (err: unknown) {
        lastErr = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw lastErr;
  }

  async send(input: string, options?: ModelCallOptions): Promise<TurnResult> {
    this._log.append({ role: "user", content: input });
    return this._callModel(options);
  }

  async *stream(input: string, options?: ModelCallOptions): AsyncGenerator<TurnChunk> {
    this._log.append({ role: "user", content: input });
    const { prefix, history, cacheAnchors } = this._assemble();
    const merged: ModelCallOptions = { ...this._modelDefaults, ...options };
    yield* this._adapter.stream({
      prefix,
      history,
      cacheAnchors,
      tools: this._prefix.tools(),
      options: merged,
    });
  }

  async submitToolResult(result: ToolResult, options?: ModelCallOptions): Promise<TurnResult> {
    this._log.append({
      role: "tool",
      tool_call_id: result.toolCallId,
      content: result.isError ? `ERROR: ${result.output}` : result.output,
    });
    return this._callModel(options);
  }

  /**
   * Stream-compatible entry for AI SDK (useChat) integration.
   *
   * Accepts UIMessages from `useChat()`, converts them to ChatMessages,
   * hydrates prior history, then streams the last user message.
   *
   * When tools with `execute` are present, uses `run()` for auto-execution.
   * Otherwise uses `stream()` for plain text streaming.
   *
   * Cache-first: only `_log` is modified via hydrate(), `_prefix` is untouched.
   */
  async *sdkStream(messages: { role: string; content: string }[]): AsyncGenerator<TurnChunk> {
    // Convert UIMessages → ChatMessages (system role is already in prefix).
    const chatMessages: ChatMessage[] = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role as ChatMessage["role"],
        content: m.content,
      }));

    if (chatMessages.length === 0) {
      yield { type: "text-delta", delta: "" };
      yield { type: "done", usage: { promptTokens: 0, completionTokens: 0 } };
      return;
    }

    // Last message is the current user input; everything before it is history.
    const lastMsg = chatMessages.pop()!;
    if (chatMessages.length > 0) {
      this.hydrate(chatMessages);
    }

    // If the agent has tools with auto-execute, use run() for full tool loop.
    if (this._toolExecutors.size > 0) {
      const result = await this.generateText(textOf(lastMsg.content));
      yield { type: "text-delta", delta: result.content };
      yield { type: "done", usage: result.usage };
      return;
    }

    // Plain text: stream normally.
    yield* this.stream(textOf(lastMsg.content));
  }

  // ── Prefix ──

  addTool(spec: ToolSpec): void;
  addTool(name: string, def: ToolDefinition): void;
  addTool(specOrName: ToolSpec | string, def?: ToolDefinition): void {
    if (typeof specOrName === "string") {
      // addTool(name, def)
      const name = specOrName;
      const d = def!;
      const spec = definitionToSpec(name, d);
      this._prefix.addTool(spec);
      if (d.execute) {
        this._toolExecutors.set(name, d.execute);
      }
    } else {
      // addTool(spec)
      this._prefix.addTool(specOrName);
    }
  }
  removeTool(name: string): void {
    this._prefix.removeTool(name);
    this._toolExecutors.delete(name);
  }
  addFewShot(msg: ChatMessage): void {
    this._prefix.addFewShot(msg);
  }
  removeFewShot(index: number): boolean {
    return this._prefix.removeFewShot(index);
  }

  // ── Keep-alive ──

  /**
   * Maintain the server-side prefix cache during idle periods.
   *
   * Adaptive by default: the ping is skipped when a real turn happened within
   * the interval (that turn already kept the cache warm), and each ping requests
   * just `max_tokens: 1` so warming costs a single output token instead of a
   * full generation. Pass a number for the interval, or an options object.
   */
  keepAlive(intervalMs?: number): { stop: () => void };
  keepAlive(opts: { intervalMs?: number; skipIfActiveWithinMs?: number }): { stop: () => void };
  keepAlive(arg?: number | { intervalMs?: number; skipIfActiveWithinMs?: number }): {
    stop: () => void;
  } {
    // Delegate to adapter if it provides a custom keep-alive (e.g. Gemini native TTL).
    if (this._adapter.keepAlive) {
      return this._adapter.keepAlive(this._prefix.toMessages());
    }

    const opts = typeof arg === "number" ? { intervalMs: arg } : (arg ?? {});
    const ms = opts.intervalMs ?? 120_000;
    // Default: any turn within the interval means the cache is already warm.
    const skipWithin = opts.skipIfActiveWithinMs ?? ms;

    if (this._keepAliveTimer) clearInterval(this._keepAliveTimer);
    this._keepAliveTimer = setInterval(() => {
      if (eventNow() - this._lastActivityAt < skipWithin) return; // recent turn — skip the billed ping
      this._adapter
        .chat({
          prefix: this._prefix.toMessages(),
          history: [{ role: "user", content: "ping" }],
          options: { maxTokens: 1 },
        })
        .then(() => {
          this._lastActivityAt = eventNow();
        })
        .catch(() => {
          /* keep-alive failure is silent */
        });
    }, ms);
    return { stop: () => this._stopKeepAlive() };
  }

  // ── StreamText ──

  /**
   * Streaming entry with full tool-call loop.
   * Accepts both a plain string and a ChatMessage[] (for AI SDK useChat integration).
   */
  streamText(input: string | ChatMessage[], opts?: StreamTextOptions): StreamTextResult {
    return new StreamTextResultImpl(this._streamWithToolLoop(input, opts));
  }

  private async *_streamWithToolLoop(
    input: string | ChatMessage[],
    opts?: StreamTextOptions,
  ): AsyncGenerator<TurnChunk> {
    const { maxSteps, onToolCall, onChunk, onStepFinish, onFinish, onError, ...callOptions } =
      opts ?? {};

    // Normalize input.
    if (typeof input === "string") {
      this._log.append({ role: "user", content: input });
    } else {
      const chatMessages: ChatMessage[] = input
        .filter((m) => m.role !== "system")
        .map((m) => ({ role: m.role as ChatMessage["role"], content: m.content }));

      if (chatMessages.length === 0) {
        yield { type: "text-delta", delta: "" };
        yield { type: "done", usage: { promptTokens: 0, completionTokens: 0 } };
        return;
      }

      const lastMsg = chatMessages.pop()!;
      if (chatMessages.length > 0) this.hydrate(chatMessages);
      this._log.append(lastMsg);
    }

    const merged: ModelCallOptions = { ...this._modelDefaults, ...callOptions };
    const limit = maxSteps ?? 10;

    let stepCount = 0;
    const totalUsage: Usage = { promptTokens: 0, completionTokens: 0 };
    const allToolCalls: ToolCall[] = [];
    let fullText = "";

    try {
      let hasToolCalls = true;

      while (hasToolCalls && stepCount <= limit) {
        hasToolCalls = false;
        let stepText = "";
        const stepToolCalls: ToolCall[] = [];
        let stepUsage: Usage | null = null;
        let stepReasoning: { text: string; signature?: string } | undefined;

        const { prefix, history, cacheAnchors } = this._assemble();
        const tools = this._prefix.tools();

        for await (const chunk of this._adapter.stream({
          prefix,
          history,
          cacheAnchors,
          tools: tools.length > 0 ? tools : undefined,
          options: merged,
        })) {
          if (chunk.type === "text-delta") {
            stepText += chunk.delta;
            fullText += chunk.delta;
            this._events.emit({ type: "text-delta", ts: eventNow(), delta: chunk.delta });
          } else if (chunk.type === "reasoning-delta") {
            this._events.emit({ type: "reasoning-delta", ts: eventNow(), delta: chunk.delta });
          } else if (chunk.type === "reasoning-done") {
            stepReasoning = { text: chunk.text, signature: chunk.signature };
          } else if (chunk.type === "tool-call-ready") {
            stepToolCalls.push(chunk.call);
            allToolCalls.push(chunk.call);
            hasToolCalls = true;
          } else if (chunk.type === "done") {
            stepUsage = chunk.usage;
          }

          onChunk?.({ chunk });
          yield chunk;
        }

        // Fallback: if adapter didn't send "done", estimate usage.
        const usage = stepUsage ?? { promptTokens: 0, completionTokens: 0 };
        totalUsage.promptTokens += usage.promptTokens;
        totalUsage.completionTokens += usage.completionTokens;

        // Accumulate cache stats from streaming (was missing — only _callModel did this).
        if (usage.caching) {
          if (!totalUsage.caching)
            totalUsage.caching = { hitTokens: 0, missTokens: 0, hitRate: 0, writeTokens: 0 };
          totalUsage.caching.hitTokens += usage.caching.hitTokens;
          totalUsage.caching.missTokens += usage.caching.missTokens;
          totalUsage.caching.writeTokens =
            (totalUsage.caching.writeTokens ?? 0) + (usage.caching.writeTokens ?? 0);
        }

        // Repair the step's tool calls (truncation fix + scavenge) — the same
        // pass the non-stream path runs. Scavenge can add a call the model leaked
        // into text/reasoning, so recompute whether this step has tool work.
        const repairedCalls = this._applyRepair(stepToolCalls, stepText, stepReasoning?.text);
        hasToolCalls = repairedCalls.length > 0;

        if (hasToolCalls && stepCount < limit) {
          stepCount++;

          // Append assistant message BEFORE tool results (correct protocol order).
          const assistantMsg: ChatMessage = {
            role: "assistant",
            content: buildAssistantContent(stepText, stepReasoning),
          };
          if (repairedCalls.length > 0) assistantMsg.tool_calls = repairedCalls;
          this._log.append(assistantMsg);

          for (const call of repairedCalls) {
            this._events.emit({ type: "tool:call", ts: eventNow(), call });
            const executor = this._toolExecutors.get(call.function.name);
            if (executor) {
              const output = await this._executeTool(call, executor);
              this._events.emit({
                type: "tool:result",
                ts: eventNow(),
                toolCallId: call.id,
                output,
                isError: false,
              });
              this._log.append({
                role: "tool",
                tool_call_id: call.id,
                content: output,
                discardable: call.function.name === "loadSkill",
              });
            } else if (onToolCall) {
              const r = await onToolCall(call);
              this._events.emit({
                type: "tool:result",
                ts: eventNow(),
                toolCallId: call.id,
                output: r.output,
                isError: r.isError ?? false,
              });
              this._log.append({
                role: "tool",
                tool_call_id: call.id,
                content: r.isError ? `ERROR: ${r.output}` : r.output,
              });
            } else {
              hasToolCalls = false;
            }
          }

          onStepFinish?.({ text: stepText, toolCalls: repairedCalls, usage, step: stepCount });
        } else {
          // Final step (no more tool calls or limit reached).
          stepCount++;
          const assistantMsg: ChatMessage = {
            role: "assistant",
            content: buildAssistantContent(stepText, stepReasoning),
          };
          if (repairedCalls.length > 0) assistantMsg.tool_calls = repairedCalls;
          this._log.append(assistantMsg);

          onStepFinish?.({ text: stepText, toolCalls: repairedCalls, usage, step: stepCount });
        }
      }

      // Update session stats.
      this._stats.turns += stepCount;
      this._stats.totalPromptTokens += totalUsage.promptTokens;
      this._stats.totalCompletionTokens += totalUsage.completionTokens;

      if (this._stats.caching && totalUsage.caching) {
        this._stats.caching.totalCacheHitTokens += totalUsage.caching.hitTokens;
        this._stats.caching.totalCacheMissTokens += totalUsage.caching.missTokens;
        this._stats.caching.totalCacheWriteTokens += totalUsage.caching.writeTokens ?? 0;
        const cacheTotal =
          this._stats.caching.totalCacheHitTokens + this._stats.caching.totalCacheMissTokens;
        this._stats.caching.cacheHitRate =
          cacheTotal > 0 ? this._stats.caching.totalCacheHitTokens / cacheTotal : 0;
        this._stats.caching.estimatedSavingsUsd = this._computeSavings(
          this._stats.caching.totalCacheHitTokens,
          this._stats.caching.totalCacheWriteTokens,
        );
        if (totalUsage.caching.missTokens > 0 && this._stats.turns > 1) {
          this._emit("cache:miss", {
            type: "unknown" as const,
            detail: `missTokens: ${totalUsage.caching.missTokens}`,
          });
        }
      }

      this._emitTurnEnd(totalUsage);
      await this._persistNewMessages();

      onFinish?.({ text: fullText, usage: totalUsage, steps: stepCount, toolCalls: allToolCalls });
    } catch (err: unknown) {
      const error = err instanceof Error ? err : new Error(String(err));
      onError?.(error);
      throw error;
    }
  }

  // ── Object generation ──

  /**
   * Generate a structured object from a prompt.
   *
   * Schema (Zod or JSON Schema) is sent as `responseFormat` — does NOT
   * enter StablePrefix. Tools are suppressed for this call.
   */
  async generateObject<T = unknown>(
    input: string,
    opts: GenerateObjectOptions<unknown>,
  ): Promise<GenerateObjectResult<T>> {
    if (!this._adapter.capabilities.structuredOutput) {
      throw new Error(
        `Model "${this._adapter.modelId}" does not support structured output (response_format). ` +
          `Use generateText() with a JSON prompt instead.`,
      );
    }

    this._log.append({ role: "user", content: input });

    const { prefix, history, cacheAnchors } = this._assemble();

    const { schema, ...callOptions } = opts;
    const responseFormat = await convertToResponseFormat(schema as Record<string, unknown>);
    const merged: ModelCallOptions = { ...this._modelDefaults, ...callOptions };

    const { content, usage } = await this._adapter.chat({
      prefix,
      history,
      cacheAnchors,
      responseFormat,
      options: merged,
    });

    // Parse JSON from content.
    let object: T;
    try {
      object = JSON.parse(content) as T;
    } catch {
      throw new Error(
        `Failed to parse generated object as JSON. Raw content: ${content.slice(0, 200)}`,
      );
    }

    // Append to message log.
    this._log.append({ role: "assistant", content });

    // Update stats.
    this._stats.turns++;
    this._stats.totalPromptTokens += usage.promptTokens;
    this._stats.totalCompletionTokens += usage.completionTokens;

    return { object, usage };
  }

  /**
   * Stream a progressively-built object from a prompt.
   *
   * Schema is sent as `responseFormat` — does NOT enter StablePrefix.
   * Tools are suppressed.
   */
  async *streamObject<T = unknown>(
    input: string,
    opts: GenerateObjectOptions<unknown>,
  ): AsyncGenerator<T> {
    this._log.append({ role: "user", content: input });

    const { prefix, history, cacheAnchors } = this._assemble();

    const { schema, ...callOptions } = opts;
    const responseFormat = await convertToResponseFormat(schema as Record<string, unknown>);
    const merged: ModelCallOptions = { ...this._modelDefaults, ...callOptions };

    let fullContent = "";

    for await (const chunk of this._adapter.stream({
      prefix,
      history,
      cacheAnchors,
      responseFormat,
      options: merged,
    })) {
      if (chunk.type === "text-delta") {
        fullContent += chunk.delta;
        // Attempt progressive JSON parse.
        try {
          yield JSON.parse(fullContent) as T;
        } catch {
          // Partial JSON — skip yielding this iteration.
        }
      } else if (chunk.type === "done") {
        // Final parse.
        try {
          yield JSON.parse(fullContent) as T;
        } catch {
          throw new Error(
            `Failed to parse streamed object as JSON. Raw: ${fullContent.slice(0, 200)}`,
          );
        }

        // Append to log and update stats.
        this._log.append({ role: "assistant", content: fullContent });
        this._stats.turns++;
        this._stats.totalPromptTokens += chunk.usage.promptTokens;
        this._stats.totalCompletionTokens += chunk.usage.completionTokens;
      }
    }
  }

  // ── Hydrate ──

  /** Restore conversation state from external history. */
  hydrate(messages: ChatMessage[]): void {
    this._log.hydrate(messages);
  }

  // ── Durable snapshot (WS-LOOP) ──

  /** Capture a serializable checkpoint (log + stats + prefix fingerprint). */
  snapshot(): AgentSnapshot {
    return {
      version: 1,
      messages: this._log.toFullHistory(),
      prefixFingerprint: this._prefix.fingerprint,
      stats: {
        turns: this._stats.turns,
        totalPromptTokens: this._stats.totalPromptTokens,
        totalCompletionTokens: this._stats.totalCompletionTokens,
      },
    };
  }

  /**
   * Restore from a {@link AgentSnapshot}. Rehydrates the log + cumulative stats
   * and, when the snapshot's prefix fingerprint no longer matches the live
   * prefix, emits a `cache:miss` (cold start) so the resume cost is visible.
   */
  restore(snapshot: AgentSnapshot): void {
    this._events.emit({ type: "loop:resumed", ts: eventNow() });
    // Heal tool-call/result pairing — a snapshot taken mid-loop (or a truncated
    // one) can have orphans the provider would reject on the next send.
    this._log.hydrate(this._healInto(snapshot.messages));
    this._stats.turns = snapshot.stats.turns;
    this._stats.totalPromptTokens = snapshot.stats.totalPromptTokens;
    this._stats.totalCompletionTokens = snapshot.stats.totalCompletionTokens;
    if (snapshot.prefixFingerprint !== this._prefix.fingerprint) {
      this._emit("cache:miss", {
        type: "cold-start" as const,
        detail: "prefix changed since snapshot — cache invalidated on resume",
      });
    }
  }

  // ── Durable store (WS-B4) ──

  /**
   * Append log messages not yet written to the {@link StateStore}. A no-op
   * without a store. Called at every turn boundary so a crash loses at most the
   * in-flight turn (write-ahead log).
   */
  private async _persistNewMessages(): Promise<void> {
    if (!this._store) return;
    const all = this._log.toFullHistory();
    for (let i = this._persistedCount; i < all.length; i++) {
      await this._store.append(this._storeKey, all[i]!);
    }
    this._persistedCount = all.length;
  }

  /**
   * Resume from the durable store: load the append-only log, heal tool-call
   * pairing, and hydrate. Also restores stats from the last snapshot if present.
   * Call on a fresh agent (same `storeKey`) before the first turn.
   */
  async restoreFromStore(): Promise<void> {
    if (!this._store) throw new Error("restoreFromStore() requires a `store` option");
    const messages = await this._store.load(this._storeKey);
    const healed = this._healInto(messages);
    this._log.hydrate(healed);
    this._persistedCount = healed.length;

    const snap = await this._store.loadSnapshot(this._storeKey);
    if (snap) {
      this._stats.turns = snap.stats.turns;
      this._stats.totalPromptTokens = snap.stats.totalPromptTokens;
      this._stats.totalCompletionTokens = snap.stats.totalCompletionTokens;
    }
    this._events.emit({ type: "loop:resumed", ts: eventNow() });
  }

  /** Write a full {@link AgentSnapshot} to the store (atomic). No-op without a store. */
  async persistSnapshot(): Promise<void> {
    if (!this._store) return;
    await this._store.snapshot(this._storeKey, this.snapshot());
  }

  // ── Lifecycle ──

  clearLog(): void {
    this._log = new MessageLog();
  }

  setSystem(system: string): void {
    this._prefix = new StablePrefix({
      system,
      tools: this._prefix.tools(),
    });
  }

  // ── Private ──

  /**
   * Execute a tool call with automatic sandbox injection.
   * Detects execute.length: 2 params → passes ToolContext.
   */
  private async _executeTool(
    call: ToolCall,
    executor: (args: Record<string, unknown>, ctx?: ToolContext) => string | Promise<string>,
  ): Promise<string> {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(call.function.arguments);
    } catch {
      parsed = {};
    }

    if (executor.length >= 2 && this._sandbox) {
      const ctx: ToolContext = { sandbox: this._sandbox };
      return String(await executor(parsed, ctx));
    }
    return String(await executor(parsed));
  }

  /**
   * Register cache-aware context segments (RAG blocks, long-term memory,
   * conversation milestones). They are assembled before the volatile history
   * tail, most-stable-first, so their tokens stay inside the cached prefix.
   * Used by `@halo-sdk/rag` and `@halo-sdk/memory`.
   */
  setContextSegments(segments: CacheSegment[]): void {
    this._contextSegments = segments;
  }

  /**
   * Run the message-pair healer, emit `messages:healed` if it changed anything,
   * and return the healed list. Shared by `restore()` and the pre-send path.
   * A well-formed log passes through with zero repairs (no event), so this is
   * safe to run every turn — idempotent and cache-stable.
   */
  private _healInto(messages: ChatMessage[]): ChatMessage[] {
    const { healed, repairs } = healMessages(messages);
    if (repairs.length > 0) {
      this._events.emit({
        type: "messages:healed",
        ts: eventNow(),
        repairs: repairs.length,
        kinds: [...new Set(repairs.map((r: HealRepair) => r.kind))],
      });
    }
    return healed;
  }

  /** Resolve history, applying ContextStrategy (prefix is read-only). */
  private _resolveHistory(): ChatMessage[] {
    const prefix = this._prefix.toMessages();
    // Heal tool-call/result pairing before sending; persist the fix so the log
    // self-corrects and we don't re-heal the same orphans every turn.
    const raw = this._log.toFullHistory();
    const { healed, repairs } = healMessages(raw);
    if (repairs.length > 0) {
      this._log.hydrate(healed);
      this._events.emit({
        type: "messages:healed",
        ts: eventNow(),
        repairs: repairs.length,
        kinds: [...new Set(repairs.map((r) => r.kind))],
      });
    }
    const history = repairs.length > 0 ? healed : raw;

    if (this._context) {
      const ctxMax = this._adapter.contextWindow;
      const prepared = this._context.prepare(prefix, history, ctxMax);
      if (prepared.modified) {
        this._emit("context:truncated", {
          droppedCount: prepared.droppedCount,
          summary: prepared.summary,
        });
        // A history edit shifts the cached prefix → attribute the induced miss.
        this._emit("cache:miss", {
          type: "truncation-induced" as const,
          detail: `context strategy dropped ${prepared.droppedCount} message(s)`,
        });
      }
      return prepared.history;
    }

    return history;
  }

  /**
   * Assemble the prefix + (anchored context segments) + volatile history into a
   * single cache-aware request shape, emitting `cache:miss` attribution for any
   * context segment whose fingerprint changed since the last turn.
   */
  private _assemble(): {
    prefix: ChatMessage[];
    history: ChatMessage[];
    cacheAnchors: CacheAnchorEntry[];
  } {
    const volatileHistory = this._resolveHistory();
    const result = this._assembler.assemble({
      prefixSegment: this._prefix,
      contextSegments: this._contextSegments.length > 0 ? this._contextSegments : undefined,
      history: volatileHistory,
    });

    // Per-segment telemetry: count assembles + invalidations so dead segments
    // (re-fetched / changed every turn, never reused) surface (WS3.5e).
    for (const seg of [this._prefix, ...this._contextSegments]) {
      const t = this._segmentTelemetry.get(seg.id) ?? {
        id: seg.id,
        kind: seg.kind,
        assembles: 0,
        invalidations: 0,
      };
      t.assembles++;
      this._segmentTelemetry.set(seg.id, t);
    }
    for (const seg of result.invalidated) {
      const t = this._segmentTelemetry.get(seg.id);
      if (t) t.invalidations++;
      this._emit("cache:miss", {
        type: "context-changed" as const,
        detail: `cache segment '${seg.id}' (${seg.kind}) changed`,
      });
    }
    return { prefix: result.prefix, history: result.history, cacheAnchors: result.cacheAnchors };
  }

  /**
   * Per-segment cache telemetry (WS3.5e): how many times each cache segment was
   * assembled vs invalidated. A segment whose `invalidations` tracks its
   * `assembles` is "dead" — it busts the cache every turn and earns nothing.
   */
  segmentTelemetry(): SegmentTelemetry[] {
    return [...this._segmentTelemetry.values()].map((t) => ({ ...t }));
  }

  /**
   * Apply the repair strategy to a step's tool calls. Shared by the non-stream
   * (`_callModel`) and streaming (`_streamWithToolLoop`) paths so both get
   * truncation repair AND scavenging — recovering a tool call the model leaked
   * into its text/reasoning channel. Runs even when `toolCalls` is empty, since
   * scavenge can add a call where the adapter parsed none.
   */
  private _applyRepair(toolCalls: ToolCall[], content: string, reasoningText?: string): ToolCall[] {
    if (!this._repair) return toolCalls;
    const rr = this._repair.repair(toolCalls, content, reasoningText);
    if (rr.fixed > 0 || rr.suppressed > 0 || rr.toolCalls.length !== toolCalls.length) {
      this._emit("repair:applied", { fixed: rr.fixed, suppressed: rr.suppressed, notes: rr.notes });
    }
    return rr.toolCalls;
  }

  private async _callModel(options?: ModelCallOptions): Promise<TurnResult> {
    this._events.emit({ type: "turn:start", ts: eventNow(), turn: this._stats.turns + 1 });
    const { prefix, history, cacheAnchors } = this._assemble();
    const tools = this._prefix.tools();

    const merged: ModelCallOptions = { ...this._modelDefaults, ...options };

    const { content, toolCalls, usage, reasoning } = await this._adapter.chat({
      prefix,
      history,
      cacheAnchors,
      tools: tools.length > 0 ? tools : undefined,
      options: merged,
    });

    // Apply repair (truncation fix + scavenge) — also runs with zero structured
    // calls so a tool call leaked into text/reasoning can still be recovered.
    const repairedCalls = this._applyRepair(toolCalls, content, reasoning?.text);

    // Append assistant message (with reasoning persisted first when present, so
    // providers that require echoing thinking back — e.g. Anthropic — get it).
    const assistantMsg: ChatMessage = {
      role: "assistant",
      content: buildAssistantContent(content, reasoning),
    };
    if (repairedCalls.length > 0) assistantMsg.tool_calls = repairedCalls;
    this._log.append(assistantMsg);

    // Update stats.
    this._stats.turns++;
    this._stats.totalPromptTokens += usage.promptTokens;
    this._stats.totalCompletionTokens += usage.completionTokens;

    if (this._stats.caching && usage.caching) {
      this._stats.caching.totalCacheHitTokens += usage.caching.hitTokens;
      this._stats.caching.totalCacheMissTokens += usage.caching.missTokens;
      this._stats.caching.totalCacheWriteTokens += usage.caching.writeTokens ?? 0;
      const total =
        this._stats.caching.totalCacheHitTokens + this._stats.caching.totalCacheMissTokens;
      this._stats.caching.cacheHitRate =
        total > 0 ? this._stats.caching.totalCacheHitTokens / total : 0;
      this._stats.caching.estimatedSavingsUsd = this._computeSavings(
        this._stats.caching.totalCacheHitTokens,
        this._stats.caching.totalCacheWriteTokens,
      );

      if (usage.caching.missTokens > 0 && this._stats.turns > 1) {
        this._emit("cache:miss", {
          type: "unknown" as const,
          detail: `missTokens: ${usage.caching.missTokens}`,
        });
      }
    }

    this._emitTurnEnd(usage);
    await this._persistNewMessages();

    return { content, toolCalls: repairedCalls, usage, reasoning };
  }

  private _emit(event: AgentEvent, payload: unknown): void {
    // Bridge legacy agent events onto the S5 HaloEvent spine.
    if (event === "cache:miss") {
      this._events.emit({
        type: "cache:miss",
        ts: eventNow(),
        reason: payload as CacheMissReason,
      });
    }

    const handlers = this._listeners.get(event);
    if (!handlers) return;
    for (const fn of handlers) {
      try {
        fn(event, payload);
      } catch {
        /* silent */
      }
    }
  }

  private _stopKeepAlive(): void {
    if (this._keepAliveTimer) {
      clearInterval(this._keepAliveTimer);
      this._keepAliveTimer = null;
    }
  }

  /**
   * Net cache savings in USD: gross read savings minus the cache-write premium.
   * Below the break-even reuse count this can be negative — writes cost more
   * than the first few reads recover. Returns null without adapter pricing.
   */
  private _computeSavings(cacheHitTokens: number, cacheWriteTokens = 0): number | null {
    const p = this._adapter.pricing;
    if (!p) return null;
    const grossReadSavings =
      (cacheHitTokens / 1000) * (p.inputPricePer1k - p.cachedInputPricePer1k);
    const writePremium =
      p.cacheWritePricePer1k !== undefined
        ? (cacheWriteTokens / 1000) * (p.cacheWritePricePer1k - p.inputPricePer1k)
        : 0;
    return grossReadSavings - writePremium;
  }
}

// ── Helpers ──

/**
 * Build assistant message content, persisting reasoning as the first content
 * part when present. Without reasoning, returns the plain string unchanged
 * (byte-identical with the legacy text-only path).
 */
function buildAssistantContent(
  text: string,
  reasoning?: { text: string; signature?: string },
): string | ContentPart[] {
  if (!reasoning || !reasoning.text) return text;
  const parts: ContentPart[] = [
    { type: "reasoning", text: reasoning.text, signature: reasoning.signature },
  ];
  if (text) parts.push({ type: "text", text });
  return parts;
}

/** Strip YAML frontmatter from SKILL.md content. */
function stripFrontmatter(content: string): string {
  const match = content.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return match ? content.slice(match[0].length).trim() : content.trim();
}

/**
 * Convert a Zod or JSON Schema to an OpenAI-compatible ResponseFormat.
 * Zod schemas are converted via dynamic import of `zod-to-json-schema`.
 * Plain JSON Schema objects pass through directly.
 */
async function convertToResponseFormat(schema: Record<string, unknown>): Promise<ResponseFormat> {
  const isZod =
    typeof schema === "object" &&
    schema !== null &&
    ("_def" in schema || typeof schema.parse === "function");

  let jsonSchema: Record<string, unknown>;

  if (isZod) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic import of optional peer dependency; types vary by version
      const mod = (await import("zod-to-json-schema")) as any;
      const zodToJsonSchema = mod.zodToJsonSchema ?? mod.default?.zodToJsonSchema ?? mod;
      jsonSchema = zodToJsonSchema(schema, {
        target: "openAi",
      }) as Record<string, unknown>;
    } catch {
      throw new Error(
        "zod-to-json-schema is required for Zod schema support. Install it as a peer dependency.",
      );
    }
  } else if (typeof schema === "object" && schema !== null && "type" in schema) {
    // Plain JSON Schema — passthrough.
    jsonSchema = schema as Record<string, unknown>;
  } else {
    throw new Error("schema must be a Zod schema or a plain JSON Schema object.");
  }

  // Extract schema name from the JSON Schema (if present) or use "output".
  const name = (jsonSchema as { name?: string }).name ?? "output";
  const cleanSchema = { ...jsonSchema };
  delete (cleanSchema as { name?: string }).name;

  return {
    type: "json_schema",
    json_schema: {
      name,
      schema: cleanSchema,
      strict: true,
    },
  };
}

// ── StreamTextResult implementation ──

/**
 * Wraps an AsyncGenerator<TurnChunk> as a lazy, single-consumer
 * StreamTextResult. The generator is NOT consumed until the first
 * `.to*()` call or `.text`/`.usage` access drives the stream.
 *
 * Internally uses `ReadableStream.tee()` to split the stream into a
 * consumer branch (returned to the user) and an accumulator branch
 * (drained in the background to fulfill the text/usage promises).
 * Pick one consumption path — `toDataStream`, `toReadableStream`,
 * or `toAsyncIterable`. They share the same underlying source;
 * calling more than one will fail with a locked-stream error.
 */
class StreamTextResultImpl implements StreamTextResult {
  private _source: AsyncGenerator<TurnChunk>;
  private _started = false;
  private _resolved = false;
  private _text = "";
  private _usage: Usage = { promptTokens: 0, completionTokens: 0 };
  private _textResolve!: (value: string) => void;
  private _usageResolve!: (value: Usage) => void;
  private _listeners = new Map<string, Set<(payload: unknown) => void>>();

  private _textPromise: Promise<string>;
  private _usagePromise: Promise<Usage>;

  /** Lazy-init: if no to*() was called, auto-drain so .text/.usage resolve. */
  get text(): Promise<string> {
    this._ensureResolved();
    return this._textPromise;
  }
  get usage(): Promise<Usage> {
    this._ensureResolved();
    return this._usagePromise;
  }

  constructor(source: AsyncGenerator<TurnChunk>) {
    this._source = source;
    this._textPromise = new Promise((r) => (this._textResolve = r));
    this._usagePromise = new Promise((r) => (this._usageResolve = r));
  }

  // ── Public ──

  toDataStream(opts?: { headers?: Record<string, string> }): Response {
    const [consumer, accumulator] = this._createStream().tee();
    this._drain(accumulator);

    const stream = this._encodeSSE(consumer);

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        ...opts?.headers,
      },
    });
  }

  toReadableStream(): ReadableStream<Uint8Array> {
    const [consumer, accumulator] = this._createStream().tee();
    this._drain(accumulator);
    return consumer;
  }

  async *toAsyncIterable(): AsyncIterable<TurnChunk> {
    const [consumer, accumulator] = this._createStream().tee();
    this._drain(accumulator);

    const reader = consumer.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            yield JSON.parse(trimmed) as TurnChunk;
          } catch {
            /* skip malformed */
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, fn: (payload: any) => void): () => void {
    let set = this._listeners.get(event);
    if (!set) {
      set = new Set();
      this._listeners.set(event, set);
    }
    set.add(fn);
    return () => set!.delete(fn);
  }

  // ── Private ──

  /**
   * Create the underlying ReadableStream on first access (lazy).
   * Accumulation of text/usage and event emissions happen inline
   * during stream consumption.
   */
  private _createStream(): ReadableStream<Uint8Array> {
    if (this._started) {
      throw new Error(
        "StreamTextResult can only be consumed once. " +
          "Pick one: toDataStream(), toReadableStream(), or toAsyncIterable().",
      );
    }
    this._started = true;

    // eslint-disable-next-line typescript/no-this-alias
    const self = this;
    const source = this._source;
    return new ReadableStream<Uint8Array>({
      async start(controller) {
        const encoder = new TextEncoder();
        try {
          for await (const chunk of source) {
            // Accumulate text/usage inline.
            if (chunk.type === "text-delta") {
              self._text += chunk.delta;
            } else if (chunk.type === "done") {
              self._usage = chunk.usage;
            }
            // Notify .on() listeners.
            self._emit(chunk.type, chunk);
            // Push serialized chunk to the stream.
            controller.enqueue(encoder.encode(JSON.stringify(chunk) + "\n"));
          }
          self._textResolve(self._text);
          self._usageResolve(self._usage);
          controller.close();
        } catch (err) {
          controller.error(err);
        }
      },
    });
  }

  /**
   * Lazy-init: if no to*() method was called before accessing .text or .usage,
   * auto-create and drain the stream so the promises resolve.
   * Safe to call multiple times — idempotent after first resolution.
   */
  private _ensureResolved(): void {
    if (this._resolved) return;
    // If to*() was already called, draining is in progress — no-op.
    if (this._started) {
      this._resolved = true;
      return;
    }
    this._resolved = true;
    const stream = this._createStream();
    const [consumer, accumulator] = stream.tee();
    this._drain(accumulator);
    // Cancel the unused consumer branch so it doesn't leak.
    consumer.cancel().catch(() => {});
  }

  /**
   * Drain a tee'd branch in the background so text/usage promises
   * resolve even when the user discards the accumulator.
   */
  private _drain(stream: ReadableStream<Uint8Array>): void {
    const reader = stream.getReader();
    // Fire-and-forget — errors surface via the main consumer.
    void (async () => {
      try {
        while (true) {
          const { done } = await reader.read();
          if (done) break;
        }
      } catch {
        /* drain errors are silent */
      }
    })();
  }

  /**
   * Convert a ReadableStream of JSON-line-encoded TurnChunks
   * into SSE format (AI SDK compatible).
   */
  private _encodeSSE(source: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        const reader = source.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        const pump = async () => {
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buf += decoder.decode(value, { stream: true });
              const lines = buf.split("\n");
              buf = lines.pop() ?? "";
              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                try {
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  const chunk: any = JSON.parse(trimmed);
                  switch (chunk.type) {
                    case "text-delta":
                      controller.enqueue(encoder.encode(`0:${JSON.stringify(chunk.delta)}\n`));
                      break;
                    case "tool-call-delta":
                    case "tool-call-ready":
                      controller.enqueue(encoder.encode(`9:${JSON.stringify([chunk])}\n`));
                      break;
                    case "done":
                      controller.enqueue(
                        encoder.encode(`d:${JSON.stringify({ usage: chunk.usage })}\n`),
                      );
                      break;
                  }
                } catch {
                  /* skip malformed JSON */
                }
              }
            }
          } catch (err: unknown) {
            controller.error(err instanceof Error ? err : new Error(String(err)));
            return;
          }
          controller.close();
        };
        pump();
      },
    });
  }

  private _emit(type: string, payload: unknown): void {
    const handlers = this._listeners.get(type);
    if (!handlers) return;
    for (const fn of handlers) {
      try {
        fn(payload);
      } catch {
        /* silent */
      }
    }
  }
}
