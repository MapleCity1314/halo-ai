import { describe, it, expect } from "vitest";
import {
  mean,
  stdev,
  percentile,
  summarize,
  compareToBaseline,
  type RunMetrics,
  type TurnMetric,
} from "../src/metrics.js";

const turn = (over: Partial<TurnMetric>): TurnMetric => ({
  turn: 1,
  coldStart: false,
  promptTokens: 1000,
  completionTokens: 50,
  cacheHitTokens: 0,
  cacheMissTokens: 1000,
  hitRate: 0,
  costUsd: 0,
  ttftMs: 100,
  totalMs: 500,
  ...over,
});

describe("statistics", () => {
  it("mean / stdev", () => {
    expect(mean([2, 4, 6])).toBe(4);
    expect(mean([])).toBe(0);
    expect(stdev([2, 4, 6])).toBeCloseTo(2, 5);
    expect(stdev([5])).toBe(0);
  });

  it("percentile (nearest-rank)", () => {
    const xs = [10, 20, 30, 40, 50];
    expect(percentile(xs, 50)).toBe(30);
    expect(percentile(xs, 95)).toBe(50);
    expect(percentile([], 50)).toBe(0);
  });
});

describe("summarize", () => {
  const run = (n: number, hitWarm: number): RunMetrics => ({
    arm: "halo",
    scenario: "s1",
    run: n,
    turns: [
      turn({ turn: 1, coldStart: true, hitRate: 0, cacheHitTokens: 0, cacheMissTokens: 1000 }),
      turn({
        turn: 2,
        coldStart: false,
        hitRate: hitWarm,
        cacheHitTokens: hitWarm * 1000,
        cacheMissTokens: (1 - hitWarm) * 1000,
        ttftMs: 80,
      }),
      turn({
        turn: 3,
        coldStart: false,
        hitRate: hitWarm,
        cacheHitTokens: hitWarm * 1000,
        cacheMissTokens: (1 - hitWarm) * 1000,
        ttftMs: 120,
      }),
    ],
  });

  it("splits cold vs warm and aggregates hit-rate", () => {
    const s = summarize([run(1, 0.9), run(2, 0.9)]);
    expect(s.coldHitRate.mean).toBe(0);
    expect(s.warmHitRate.mean).toBeCloseTo(0.9, 5);
    expect(s.warmHitRate.n).toBe(4); // 2 warm turns × 2 runs
    expect(s.runs).toBe(2);
    expect(s.turnsPerRun).toBe(3);
  });

  it("overall hit-rate is token-weighted across all turns", () => {
    // cold: 0/1000 hit; warm×2: 900/1000 each → total 1800 hit / 3000.
    const s = summarize([run(1, 0.9)]);
    expect(s.overallHitRate).toBeCloseTo(1800 / 3000, 5);
  });

  it("throws on empty input", () => {
    expect(() => summarize([])).toThrow();
  });
});

describe("compareToBaseline", () => {
  it("computes hit-rate gain and cost/ttft reduction", () => {
    const naive = summarize([
      {
        arm: "naive",
        scenario: "s1",
        run: 1,
        turns: [
          turn({ turn: 1, coldStart: true, costUsd: 0.001, hitRate: 0 }),
          turn({ turn: 2, hitRate: 0, costUsd: 0.001, ttftMs: 200 }),
        ],
      },
    ]);
    const halo = summarize([
      {
        arm: "halo",
        scenario: "s1",
        run: 1,
        turns: [
          turn({ turn: 1, coldStart: true, costUsd: 0.001, hitRate: 0 }),
          turn({ turn: 2, hitRate: 0.9, costUsd: 0.0002, ttftMs: 100 }),
        ],
      },
    ]);
    const c = compareToBaseline(halo, naive);
    expect(c.warmHitRateGain).toBeCloseTo(0.9, 5);
    expect(c.costReduction).toBeGreaterThan(0); // halo cheaper
    expect(c.ttftReduction).toBeCloseTo(0.5, 5); // 100 vs 200 p50
  });
});
