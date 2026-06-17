import type { ToolCall, Usage } from "./types.js";
import type { CacheMissReason } from "./session.js";

/**
 * The single typed observability event stream (S5 spine).
 *
 * Every subsystem — the agent loop, cache accounting, tool execution,
 * human-in-the-loop, durable loop, and the gateway — emits onto this one
 * stream. Backends (`@halo-sdk/otel`), frontends (`@halo-sdk/react`), and the
 * gateway all consume it without coupling to each other.
 *
 * `ts` is a millisecond epoch timestamp captured at emit time.
 */
export type HaloEvent =
  | { type: "turn:start"; ts: number; turn: number }
  | { type: "turn:end"; ts: number; turn: number; usage: Usage }
  | { type: "text-delta"; ts: number; delta: string }
  | { type: "reasoning-delta"; ts: number; delta: string }
  | { type: "cache:hit"; ts: number; hitTokens: number; missTokens: number; hitRate: number }
  | { type: "cache:miss"; ts: number; reason: CacheMissReason }
  | {
      type: "cost";
      ts: number;
      promptTokens: number;
      completionTokens: number;
      estimatedUsd: number | null;
    }
  | { type: "tool:call"; ts: number; call: ToolCall }
  | { type: "tool:result"; ts: number; toolCallId: string; output: string; isError: boolean }
  | { type: "tool:error"; ts: number; toolCallId: string; error: string }
  // Reserved for WS-LOOP (durable/fault-tolerant loop):
  | { type: "loop:step"; ts: number; step: number }
  | { type: "loop:detected"; ts: number; toolName: string; count: number; policy: string }
  | { type: "messages:healed"; ts: number; repairs: number; kinds: string[] }
  | { type: "loop:paused"; ts: number; reason: string }
  | { type: "loop:resumed"; ts: number }
  | { type: "loop:error"; ts: number; step: number; error: string; policy: string }
  // Reserved for WS-HITL (human-in-the-loop):
  | { type: "hitl:pending"; ts: number; call: ToolCall }
  | { type: "hitl:resolved"; ts: number; toolCallId: string; decision: string }
  // Reserved for WS-GW (gateway routing):
  | { type: "route"; ts: number; provider: string; model: string; reason: string };

/** A subscriber to the {@link HaloEvent} stream. */
export type Observer = (event: HaloEvent) => void;

/**
 * A tiny synchronous fan-out hub for {@link HaloEvent}s. Observer exceptions are
 * swallowed so one bad subscriber can't break the agent loop. Also exposes an
 * async-iterable view via {@link events} for pull-based consumers.
 */
export class EventBus {
  private _observers = new Set<Observer>();

  /** Subscribe. Returns an unsubscribe function. */
  observe(fn: Observer): () => void {
    this._observers.add(fn);
    return () => {
      this._observers.delete(fn);
    };
  }

  /** Emit an event to all current observers. */
  emit(event: HaloEvent): void {
    for (const fn of this._observers) {
      try {
        fn(event);
      } catch {
        /* an observer throwing must not break the agent */
      }
    }
  }

  /** Number of active observers (diagnostics). */
  get observerCount(): number {
    return this._observers.size;
  }

  /**
   * A pull-based async iterator over future events. Buffers events that arrive
   * between `next()` calls. The iterator never ends on its own — break out of
   * the `for await` loop (or call `return()`) to unsubscribe.
   */
  events(): AsyncIterableIterator<HaloEvent> {
    const queue: HaloEvent[] = [];
    let resolve: ((r: IteratorResult<HaloEvent>) => void) | null = null;

    const unsubscribe = this.observe((event) => {
      if (resolve) {
        resolve({ value: event, done: false });
        resolve = null;
      } else {
        queue.push(event);
      }
    });

    const iterator: AsyncIterableIterator<HaloEvent> = {
      next(): Promise<IteratorResult<HaloEvent>> {
        if (queue.length > 0) {
          return Promise.resolve({ value: queue.shift()!, done: false });
        }
        return new Promise((r) => {
          resolve = r;
        });
      },
      return(): Promise<IteratorResult<HaloEvent>> {
        unsubscribe();
        if (resolve) {
          resolve({ value: undefined, done: true });
          resolve = null;
        }
        return Promise.resolve({ value: undefined, done: true });
      },
      [Symbol.asyncIterator]() {
        return this;
      },
    };
    return iterator;
  }
}

/** Current epoch milliseconds — overridable in tests via {@link setEventClock}. */
let _now: () => number = () => Date.now();

/** Override the clock used to stamp events (tests / determinism). */
export function setEventClock(fn: () => number): void {
  _now = fn;
}

/** Read the current event clock. */
export function eventNow(): number {
  return _now();
}
