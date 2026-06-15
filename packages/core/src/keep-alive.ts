import type { ChatMessage } from "./types.js";
import type { ModelAdapter } from "./model-adapter.js";

/**
 * One cluster-wide keep-alive for a prefix shared by many sessions.
 *
 * When N sessions share the same {@link StablePrefix} (same system + tools +
 * few-shots), they hit one server-side cache entry — so they need *one*
 * warming ping, not N timers each burning tokens. Register/unregister interest;
 * the single `max_tokens: 1` ping runs while at least one session is active and
 * stops when the last one leaves.
 *
 * ```ts
 * const warm = new SharedPrefixKeepAlive(adapter, prefixMessages);
 * const a = warm.acquire(); // session A
 * const b = warm.acquire(); // session B — still one timer
 * a(); b();                 // last release stops the timer
 * ```
 */
export class SharedPrefixKeepAlive {
  private readonly _adapter: ModelAdapter;
  private readonly _prefix: ChatMessage[];
  private readonly _intervalMs: number;
  private _refs = 0;
  private _timer: ReturnType<typeof setInterval> | null = null;

  constructor(adapter: ModelAdapter, prefix: ChatMessage[], opts?: { intervalMs?: number }) {
    this._adapter = adapter;
    this._prefix = prefix;
    this._intervalMs = opts?.intervalMs ?? 120_000;
  }

  /** Number of sessions currently keeping this prefix warm. */
  get refCount(): number {
    return this._refs;
  }

  /** Register interest. Returns a release function (idempotent). */
  acquire(): () => void {
    this._refs++;
    if (this._refs === 1) this._start();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this._refs = Math.max(0, this._refs - 1);
      if (this._refs === 0) this._stop();
    };
  }

  private _start(): void {
    if (this._timer) return;
    this._timer = setInterval(() => {
      this._adapter
        .chat({
          prefix: this._prefix,
          history: [{ role: "user", content: "ping" }],
          options: { maxTokens: 1 },
        })
        .catch(() => {
          /* silent */
        });
    }, this._intervalMs);
  }

  private _stop(): void {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }
}
