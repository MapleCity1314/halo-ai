import type {
  ChatParams,
  ModelAdapter,
  ModelCapabilities,
  PricingInfo,
  TurnChunk,
  Usage,
} from "@halo-sdk/core";

// ── Telemetry ──

/** A finished span, shaped after the OpenTelemetry GenAI semantic conventions. */
export interface GenAISpan {
  name: string;
  /** OTel GenAI semconv attributes (`gen_ai.*`). */
  attributes: Record<string, string | number | boolean>;
  durationMs: number;
  error?: string;
}

export interface TelemetryOptions {
  /** Provider/system label → `gen_ai.system` (e.g. "anthropic"). Default: modelId. */
  system?: string;
  /** Operation label → `gen_ai.operation.name`. Default per method. */
  operation?: string;
  /** Receives each finished span. Bridge to an OTel exporter or a logger. */
  onSpan: (span: GenAISpan) => void;
  /** Clock for durations (tests). Default `Date.now`. */
  now?: () => number;
}

function spanAttributes(
  adapter: ModelAdapter,
  system: string,
  operation: string,
  usage?: Usage,
): Record<string, string | number | boolean> {
  const attrs: Record<string, string | number | boolean> = {
    "gen_ai.system": system,
    "gen_ai.operation.name": operation,
    "gen_ai.request.model": adapter.modelId,
  };
  if (usage) {
    attrs["gen_ai.usage.input_tokens"] = usage.promptTokens;
    attrs["gen_ai.usage.output_tokens"] = usage.completionTokens;
    if (usage.caching) {
      attrs["halo.cache.hit_tokens"] = usage.caching.hitTokens;
      attrs["halo.cache.miss_tokens"] = usage.caching.missTokens;
      attrs["halo.cache.hit_rate"] = usage.caching.hitRate;
    }
  }
  return attrs;
}

/**
 * Wrap a {@link ModelAdapter} with OpenTelemetry GenAI-semconv telemetry.
 *
 * Each `chat`/`stream` call produces a {@link GenAISpan} (timed, with
 * `gen_ai.*` token attributes and Halo cache attributes) handed to `onSpan` —
 * bridge it to an OTel exporter or any sink. Dependency-free: it does not import
 * `@opentelemetry/*`, so it adds no weight unless you wire a real exporter.
 */
export function withTelemetry(adapter: ModelAdapter, opts: TelemetryOptions): ModelAdapter {
  const system = opts.system ?? adapter.modelId;
  const now = opts.now ?? (() => Date.now());

  return {
    ...passthrough(adapter),
    async chat(params: ChatParams) {
      const start = now();
      try {
        const result = await adapter.chat(params);
        opts.onSpan({
          name: "chat",
          attributes: spanAttributes(adapter, system, opts.operation ?? "chat", result.usage),
          durationMs: now() - start,
        });
        return result;
      } catch (err: unknown) {
        opts.onSpan({
          name: "chat",
          attributes: spanAttributes(adapter, system, opts.operation ?? "chat"),
          durationMs: now() - start,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err instanceof Error ? err : new Error(String(err));
      }
    },
    async *stream(params: ChatParams): AsyncGenerator<TurnChunk> {
      const start = now();
      let usage: Usage | undefined;
      try {
        for await (const chunk of adapter.stream(params)) {
          if (chunk.type === "done") usage = chunk.usage;
          yield chunk;
        }
        opts.onSpan({
          name: "stream",
          attributes: spanAttributes(adapter, system, opts.operation ?? "stream", usage),
          durationMs: now() - start,
        });
      } catch (err: unknown) {
        opts.onSpan({
          name: "stream",
          attributes: spanAttributes(adapter, system, opts.operation ?? "stream", usage),
          durationMs: now() - start,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err instanceof Error ? err : new Error(String(err));
      }
    },
  };
}

// ── Retry ──

export interface RetryOptions {
  /** Max additional attempts after the first. Default 2. */
  maxRetries?: number;
  /** Base backoff in ms (doubles each attempt). Default 200. Set 0 in tests. */
  baseDelayMs?: number;
  /** Decide whether an error is worth retrying. Default: retry everything. */
  isRetryable?: (error: Error) => boolean;
  /** Sleep impl (tests). Default real setTimeout. */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  ms <= 0 ? Promise.resolve() : new Promise((r) => setTimeout(r, ms));

/**
 * Wrap a {@link ModelAdapter} with exponential-backoff retries on transient
 * errors. Retries `chat`, and `stream` failures that occur **before the first
 * chunk** (retrying mid-stream would duplicate already-emitted output).
 */
export function withRetry(adapter: ModelAdapter, opts?: RetryOptions): ModelAdapter {
  const maxRetries = opts?.maxRetries ?? 2;
  const baseDelay = opts?.baseDelayMs ?? 200;
  const isRetryable = opts?.isRetryable ?? (() => true);
  const sleep = opts?.sleep ?? defaultSleep;

  async function run<T>(fn: () => Promise<T>): Promise<T> {
    let lastErr: Error = new Error("retry failed");
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await fn();
      } catch (err: unknown) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (attempt === maxRetries || !isRetryable(lastErr)) throw lastErr;
        await sleep(baseDelay * 2 ** attempt);
      }
    }
    throw lastErr;
  }

  return {
    ...passthrough(adapter),
    chat(params: ChatParams) {
      return run(() => adapter.chat(params));
    },
    async *stream(params: ChatParams): AsyncGenerator<TurnChunk> {
      // Retry only the initial connection (first chunk); then stream straight through.
      const gen = await run(async () => {
        const g = adapter.stream(params);
        const first = await g.next();
        return { g, first };
      });
      if (!gen.first.done) yield gen.first.value;
      yield* gen.g;
    },
  };
}

/** Copy the non-method surface (identity, capabilities, pricing, keepAlive). */
function passthrough(adapter: ModelAdapter): {
  modelId: string;
  contextWindow: number;
  capabilities: ModelCapabilities;
  pricing?: PricingInfo;
  keepAlive?: ModelAdapter["keepAlive"];
} {
  const base: {
    modelId: string;
    contextWindow: number;
    capabilities: ModelCapabilities;
    pricing?: PricingInfo;
    keepAlive?: ModelAdapter["keepAlive"];
  } = {
    modelId: adapter.modelId,
    contextWindow: adapter.contextWindow,
    capabilities: adapter.capabilities,
  };
  if (adapter.pricing) base.pricing = adapter.pricing;
  if (adapter.keepAlive) base.keepAlive = adapter.keepAlive.bind(adapter);
  return base;
}
