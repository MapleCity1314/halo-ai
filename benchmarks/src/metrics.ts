/**
 * Metric types + pure statistics for the live cache benchmark.
 *
 * Everything here is deterministic and side-effect-free so it can be unit-tested
 * with synthetic data — no API calls. The live harness (`harness.ts`) produces
 * `RunMetrics`; this module aggregates many runs into a reportable summary with
 * mean ± standard deviation and p50/p95 latency.
 */

/** One scenario "turn" = one user input → (possibly multi-step) agent response. */
export interface TurnMetric {
  /** 1-based index within the scenario. */
  turn: number;
  /** True for the first turn — the cold-start prefix write, reported separately. */
  coldStart: boolean;
  promptTokens: number;
  completionTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  /** hitTokens / (hit + miss); 0 when the provider reported no prompt tokens. */
  hitRate: number;
  /** Estimated USD for this turn (net of write premium); null without pricing. */
  costUsd: number | null;
  /** Time to first generated token (ms); null if the turn produced no stream chunk. */
  ttftMs: number | null;
  /** Wall-clock for the whole turn (ms), including any tool loop. */
  totalMs: number;
}

/** All turns of one scenario run through one arm, one repetition. */
export interface RunMetrics {
  arm: string;
  scenario: string;
  /** 1-based repetition index. */
  run: number;
  turns: TurnMetric[];
}

export interface Stat {
  mean: number;
  /** Sample standard deviation (n-1). 0 when n < 2. */
  stdev: number;
  n: number;
}

export interface Latencies {
  p50: number;
  p95: number;
  mean: number;
  n: number;
}

/** Aggregated view of K runs of one (arm, scenario). */
export interface ArmSummary {
  arm: string;
  scenario: string;
  runs: number;
  turnsPerRun: number;
  /** Per-turn hit rate over warm turns (turn ≥ 2), across all runs. */
  warmHitRate: Stat;
  /** Per-turn hit rate over cold turns (turn 1), across all runs. */
  coldHitRate: Stat;
  /** Token-weighted hit rate over every turn: Σhit / Σ(hit+miss). */
  overallHitRate: number;
  /** Total USD per run (sum of turn costs), aggregated across runs. */
  costPerRun: Stat;
  /** TTFT distribution over warm turns. */
  ttftWarmMs: Latencies;
  /** TTFT distribution over cold turns. */
  ttftColdMs: Latencies;
  totalCacheHitTokens: number;
  totalCacheMissTokens: number;
}

export function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  const variance = xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
  return Math.sqrt(variance);
}

export function stat(xs: number[]): Stat {
  return { mean: mean(xs), stdev: stdev(xs), n: xs.length };
}

/** Nearest-rank percentile over a copy-sorted array. `p` in [0, 100]. */
export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  const idx = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[idx]!;
}

export function latencies(xs: number[]): Latencies {
  return { p50: percentile(xs, 50), p95: percentile(xs, 95), mean: mean(xs), n: xs.length };
}

/** Aggregate K runs of a single (arm, scenario) into one summary. */
export function summarize(runs: RunMetrics[]): ArmSummary {
  if (runs.length === 0) throw new Error("summarize: no runs");
  const arm = runs[0]!.arm;
  const scenario = runs[0]!.scenario;

  const allTurns = runs.flatMap((r) => r.turns);
  const warm = allTurns.filter((t) => !t.coldStart);
  const cold = allTurns.filter((t) => t.coldStart);

  const ttft = (ts: TurnMetric[]): number[] =>
    ts.map((t) => t.ttftMs).filter((v): v is number => v !== null);

  const costPerRunValues = runs.map((r) => r.turns.reduce((sum, t) => sum + (t.costUsd ?? 0), 0));

  const totalHit = allTurns.reduce((s, t) => s + t.cacheHitTokens, 0);
  const totalMiss = allTurns.reduce((s, t) => s + t.cacheMissTokens, 0);

  return {
    arm,
    scenario,
    runs: runs.length,
    turnsPerRun: runs[0]!.turns.length,
    warmHitRate: stat(warm.map((t) => t.hitRate)),
    coldHitRate: stat(cold.map((t) => t.hitRate)),
    overallHitRate: totalHit + totalMiss > 0 ? totalHit / (totalHit + totalMiss) : 0,
    costPerRun: stat(costPerRunValues),
    ttftWarmMs: latencies(ttft(warm)),
    ttftColdMs: latencies(ttft(cold)),
    totalCacheHitTokens: totalHit,
    totalCacheMissTokens: totalMiss,
  };
}

/** A head-to-head delta of one arm against a baseline (e.g. halo vs naive). */
export interface ArmComparison {
  arm: string;
  baseline: string;
  scenario: string;
  /** Absolute warm hit-rate gain (arm − baseline), in [-1, 1]. */
  warmHitRateGain: number;
  /** Fractional cost reduction (1 − arm/baseline) over per-run cost; null if baseline is 0. */
  costReduction: number | null;
  /** Fractional warm-TTFT reduction (1 − arm/baseline); null if baseline p50 is 0. */
  ttftReduction: number | null;
}

export function compareToBaseline(arm: ArmSummary, baseline: ArmSummary): ArmComparison {
  const baseCost = baseline.costPerRun.mean;
  const baseTtft = baseline.ttftWarmMs.p50;
  return {
    arm: arm.arm,
    baseline: baseline.arm,
    scenario: arm.scenario,
    warmHitRateGain: arm.warmHitRate.mean - baseline.warmHitRate.mean,
    costReduction: baseCost > 0 ? 1 - arm.costPerRun.mean / baseCost : null,
    ttftReduction: baseTtft > 0 ? 1 - arm.ttftWarmMs.p50 / baseTtft : null,
  };
}
