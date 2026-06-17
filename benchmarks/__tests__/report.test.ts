import { describe, it, expect } from "vitest";
import { renderReport, svgBarChart, type ReportMeta } from "../src/report.js";
import { summarize, compareToBaseline, type RunMetrics } from "../src/metrics.js";

const meta: ReportMeta = {
  model: "deepseek-v4-flash",
  provider: "deepseek",
  runsPerArm: 2,
  generatedAt: "2026-06-17T00:00:00.000Z",
  gitSha: "abc1234",
  nodeVersion: "v22.0.0",
  temperature: 0,
};

const mkRun = (arm: string, warmHit: number): RunMetrics => ({
  arm,
  scenario: "s1-tool-loop",
  run: 1,
  turns: [
    {
      turn: 1,
      coldStart: true,
      promptTokens: 1000,
      completionTokens: 50,
      cacheHitTokens: 0,
      cacheMissTokens: 1000,
      hitRate: 0,
      costUsd: 0.001,
      ttftMs: 200,
      totalMs: 800,
    },
    {
      turn: 2,
      coldStart: false,
      promptTokens: 1200,
      completionTokens: 40,
      cacheHitTokens: warmHit * 1200,
      cacheMissTokens: (1 - warmHit) * 1200,
      hitRate: warmHit,
      costUsd: 0.0003,
      ttftMs: 120,
      totalMs: 500,
    },
  ],
});

describe("svgBarChart", () => {
  it("renders an svg with one bar per series and escapes text", () => {
    const svg = svgBarChart("Title <x>", [{ label: "halo", value: 0.9, color: "#0a0" }]);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("90.0%");
    expect(svg).toContain("Title &lt;x&gt;");
  });

  it("clamps out-of-range values without throwing", () => {
    expect(() => svgBarChart("t", [{ label: "a", value: 1.5, color: "#000" }])).not.toThrow();
  });
});

describe("renderReport", () => {
  it("includes summary rows, a comparison, and an svg", () => {
    const naive = summarize([mkRun("naive", 0)]);
    const halo = summarize([mkRun("halo", 0.9)]);
    const md = renderReport(meta, [naive, halo], [compareToBaseline(halo, naive)]);

    expect(md).toContain("# Cache Benchmark");
    expect(md).toContain("`naive`");
    expect(md).toContain("`halo`");
    expect(md).toContain("vs. baseline");
    expect(md).toContain("<svg");
    expect(md).toContain("deepseek-v4-flash");
    expect(md).toContain("abc1234");
  });
});
