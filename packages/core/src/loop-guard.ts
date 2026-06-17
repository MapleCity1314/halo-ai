import type { ToolCall } from "./types.js";
import { stableStringify } from "./canonical.js";

/**
 * What to do when the model is stuck repeating the same tool call.
 *
 * - `reflect` (default) — don't run the tool; feed back a note telling the model
 *   it is looping, so it can change course or answer. The cheapest escape.
 * - `skip` — suppress the call silently (records a short skip note).
 * - `abort` — throw, ending the loop.
 *
 * When a human-in-the-loop `approveToolCall` gate is present, a detected loop is
 * surfaced as a `loop:detected` event and routed to that gate instead of being
 * auto-handled — the human decides.
 */
export type LoopPolicy = "reflect" | "skip" | "abort";

export interface LoopGuardOptions {
  /** Sliding window of recent calls to consider. Default 6. */
  window?: number;
  /** Identical-call count within the window that counts as a storm. Default 3. */
  threshold?: number;
  /** What to do on a detected storm (absent a HITL gate). Default `reflect`. */
  policy?: LoopPolicy;
}

export interface LoopVerdict {
  /** True once the same `(tool, args)` signature recurs `threshold` times. */
  storm: boolean;
  toolName: string;
  /** Occurrences of this exact signature within the window (including this one). */
  count: number;
}

/**
 * Detects tool-call storms — the model calling the same tool with identical
 * arguments over and over, a common failure that burns tokens and never
 * progresses. Arguments are compared by a canonical (key-sorted) fingerprint, so
 * a reordered-but-equivalent argument object still counts as the same call.
 *
 * The guard only *detects*; the agent loop enforces the {@link LoopPolicy} (and
 * prefers a HITL gate when one is present). Pure and deterministic — unit-testable
 * without a model.
 */
export class LoopGuard {
  readonly policy: LoopPolicy;
  private readonly _window: number;
  private readonly _threshold: number;
  private _recent: string[] = [];

  constructor(opts?: LoopGuardOptions) {
    this._window = Math.max(1, opts?.window ?? 6);
    this._threshold = Math.max(2, opts?.threshold ?? 3);
    this.policy = opts?.policy ?? "reflect";
  }

  /** Record a call and report whether it constitutes a storm. */
  record(call: ToolCall): LoopVerdict {
    const sig = `${call.function.name}:${this._canonicalArgs(call.function.arguments)}`;
    this._recent.push(sig);
    if (this._recent.length > this._window) this._recent.shift();
    let count = 0;
    for (const s of this._recent) if (s === sig) count++;
    return { storm: count >= this._threshold, toolName: call.function.name, count };
  }

  /** Clear the window (e.g. at the start of a new user turn). */
  reset(): void {
    this._recent = [];
  }

  private _canonicalArgs(args: string): string {
    try {
      return stableStringify(JSON.parse(args));
    } catch {
      return args; // unparseable args — compare raw
    }
  }
}
