import type { HaloEvent } from "./events.js";

/** A point-in-time cacheability report. */
export interface CacheProfile {
  turns: number;
  totalHitTokens: number;
  totalMissTokens: number;
  hitRate: number;
  estimatedUsd: number | null;
  /** A → F letter grade derived from the steady-state hit rate. */
  grade: "A" | "B" | "C" | "D" | "F";
}

/**
 * Dynamic cacheability profiler. Subscribe it to an agent's event stream
 * (`agent.observe(profiler.observe)`) and read `report()` to see the live
 * prefix-cache hit rate, token split, estimated spend, and a letter grade —
 * the user-facing counterpart to the static {@link analyzePrefix} advisor.
 */
export class CacheProfiler {
  private _turns = 0;
  private _hit = 0;
  private _miss = 0;
  private _cost = 0;
  private _hasCost = false;

  /** Bound observer — pass directly to `HaloAgent.observe`. */
  readonly observe = (event: HaloEvent): void => {
    switch (event.type) {
      case "turn:end":
        this._turns++;
        break;
      case "cache:hit":
        this._hit += event.hitTokens;
        this._miss += event.missTokens;
        break;
      case "cost":
        if (event.estimatedUsd !== null) {
          this._cost += event.estimatedUsd;
          this._hasCost = true;
        }
        break;
    }
  };

  report(): CacheProfile {
    const total = this._hit + this._miss;
    const hitRate = total > 0 ? this._hit / total : 0;
    return {
      turns: this._turns,
      totalHitTokens: this._hit,
      totalMissTokens: this._miss,
      hitRate,
      estimatedUsd: this._hasCost ? this._cost : null,
      grade: gradeFor(hitRate),
    };
  }

  /** Reset all counters. */
  reset(): void {
    this._turns = 0;
    this._hit = 0;
    this._miss = 0;
    this._cost = 0;
    this._hasCost = false;
  }
}

function gradeFor(hitRate: number): CacheProfile["grade"] {
  if (hitRate >= 0.9) return "A";
  if (hitRate >= 0.75) return "B";
  if (hitRate >= 0.5) return "C";
  if (hitRate >= 0.25) return "D";
  return "F";
}
