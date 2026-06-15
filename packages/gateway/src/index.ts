import {
  eventNow,
  type ChatParams,
  type HaloEvent,
  type ModelAdapter,
  type ModelCapabilities,
  type PricingInfo,
  type ToolCall,
  type TurnChunk,
  type Usage,
} from "@halo-sdk/core";

/** A named provider in the gateway's routing pool. */
export interface GatewayRoute {
  /** Human-readable provider name (for route events + diagnostics). */
  name: string;
  adapter: ModelAdapter;
}

/**
 * Reserved extension seam.
 *
 * The gateway is the designated integration point for a forthcoming
 * maintainer-defined capability (TBD). Implementations receive every request
 * and response and **must** emit their activity onto the S5 event stream via
 * the gateway's route/observer callback rather than logging out of band. This
 * interface and its call sites will change when that capability lands.
 */
export interface GatewayMiddleware {
  beforeRequest?(ctx: { route: GatewayRoute; params: ChatParams }): void | Promise<void>;
  afterResponse?(ctx: { route: GatewayRoute; usage?: Usage }): void | Promise<void>;
}

export interface GatewayOptions {
  /** Providers in priority order; the first is the default route. */
  routes: GatewayRoute[];
  /**
   * Sink for `route` {@link HaloEvent}s. Wire it to an agent's observer, e.g.
   * `new GatewayAdapter({ routes, onEvent: (e) => bus.emit(e) })`.
   */
  onEvent?: (event: Extract<HaloEvent, { type: "route" }>) => void;
  /** Reserved extension seam (see {@link GatewayMiddleware}). */
  middleware?: GatewayMiddleware;
}

/**
 * A cache-aware {@link ModelAdapter} that fronts a pool of providers.
 *
 * - **Sticky routing** — requests stay on the last provider that succeeded, so
 *   that provider's prefix cache stays warm; the gateway only moves on failure.
 * - **Fallback chains** — on error it tries the remaining providers in order;
 *   a fallback never silently discards a warm cache because routing is sticky,
 *   not round-robin.
 *
 * Composes with the `@halo-sdk/otel` decorators (wrap each route's adapter) and
 * emits a `route` event (onto the S5 spine via `onEvent`) for every decision.
 */
export class GatewayAdapter implements ModelAdapter {
  private readonly _routes: GatewayRoute[];
  private readonly _onEvent: ((event: Extract<HaloEvent, { type: "route" }>) => void) | undefined;
  private readonly _middleware: GatewayMiddleware | undefined;
  private _preferred = 0;

  constructor(opts: GatewayOptions) {
    if (!opts.routes.length) throw new Error("GatewayAdapter requires at least one route.");
    this._routes = opts.routes;
    this._onEvent = opts.onEvent;
    this._middleware = opts.middleware;
  }

  // Surface the currently-preferred provider's capabilities/pricing/identity.
  private get _primary(): ModelAdapter {
    return this._routes[this._preferred]!.adapter;
  }
  get modelId(): string {
    return this._primary.modelId;
  }
  get contextWindow(): number {
    return this._primary.contextWindow;
  }
  get capabilities(): ModelCapabilities {
    return this._primary.capabilities;
  }
  get pricing(): PricingInfo | undefined {
    return this._primary.pricing;
  }

  /** Provider order the gateway will try this call: preferred first, then the rest. */
  private _order(): number[] {
    const order = [this._preferred];
    for (let i = 0; i < this._routes.length; i++) if (i !== this._preferred) order.push(i);
    return order;
  }

  private _emitRoute(route: GatewayRoute, reason: string): void {
    this._onEvent?.({
      type: "route",
      ts: eventNow(),
      provider: route.name,
      model: route.adapter.modelId,
      reason,
    });
  }

  async chat(params: ChatParams): Promise<{
    content: string;
    toolCalls: ToolCall[];
    usage: Usage;
    reasoning?: { text: string; signature?: string };
  }> {
    let lastErr: Error = new Error("no routes");
    const order = this._order();
    for (let oi = 0; oi < order.length; oi++) {
      const idx = order[oi]!;
      const route = this._routes[idx]!;
      try {
        await this._middleware?.beforeRequest?.({ route, params });
        this._emitRoute(route, oi === 0 ? "sticky" : `fallback:${lastErr.message}`);
        const result = await route.adapter.chat(params);
        await this._middleware?.afterResponse?.({ route, usage: result.usage });
        this._preferred = idx; // stay sticky on the provider that worked
        return result;
      } catch (err: unknown) {
        lastErr = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw lastErr;
  }

  async *stream(params: ChatParams): AsyncGenerator<TurnChunk> {
    const order = this._order();
    let lastErr: Error = new Error("no routes");
    for (let oi = 0; oi < order.length; oi++) {
      const idx = order[oi]!;
      const route = this._routes[idx]!;
      try {
        await this._middleware?.beforeRequest?.({ route, params });
        // Open the stream eagerly so connection errors are caught here for fallback.
        const gen = route.adapter.stream(params);
        const first = await gen.next();
        this._emitRoute(route, oi === 0 ? "sticky" : `fallback:${lastErr.message}`);
        this._preferred = idx;
        if (!first.done) yield first.value;
        yield* gen;
        await this._middleware?.afterResponse?.({ route });
        return;
      } catch (err: unknown) {
        lastErr = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw lastErr;
  }
}
