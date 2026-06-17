/**
 * Render benchmark summaries to a human-readable REPORT.md, including a
 * hand-rolled SVG bar chart (no charting dependency). Pure string-building so it
 * is unit-testable without running a benchmark.
 */
import type { ArmSummary, ArmComparison } from "./metrics.js";

export interface ReportMeta {
  model: string;
  provider: string;
  runsPerArm: number;
  generatedAt: string;
  gitSha: string;
  nodeVersion: string;
  temperature: number;
}

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const usd = (x: number): string => `$${x.toFixed(6)}`;
const ms = (x: number): string => `${x.toFixed(0)}ms`;

/** A grouped SVG bar chart. Each group is one arm; bars are 0..1 fractions. */
export function svgBarChart(
  title: string,
  bars: { label: string; value: number; color: string }[],
): string {
  const W = 520;
  const barH = 26;
  const gap = 12;
  const left = 150;
  const top = 40;
  const trackW = W - left - 60;
  const H = top + bars.length * (barH + gap) + 10;

  const rows = bars
    .map((b, i) => {
      const y = top + i * (barH + gap);
      const w = Math.max(0, Math.min(1, b.value)) * trackW;
      const valueLabel = `${(b.value * 100).toFixed(1)}%`;
      return [
        `<text x="${left - 10}" y="${y + barH / 2 + 4}" text-anchor="end" font-size="13" fill="#444">${escapeXml(b.label)}</text>`,
        `<rect x="${left}" y="${y}" width="${trackW}" height="${barH}" rx="4" fill="#eee"/>`,
        `<rect x="${left}" y="${y}" width="${w.toFixed(1)}" height="${barH}" rx="4" fill="${b.color}"/>`,
        `<text x="${left + w + 6}" y="${y + barH / 2 + 4}" font-size="12" fill="#444">${valueLabel}</text>`,
      ].join("\n  ");
    })
    .join("\n  ");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeXml(title)}">`,
    `  <text x="16" y="24" font-size="15" font-weight="600" fill="#222">${escapeXml(title)}</text>`,
    `  ${rows}`,
    `</svg>`,
  ].join("\n");
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Build the full REPORT.md content from per-arm summaries + comparisons. */
export function renderReport(
  meta: ReportMeta,
  summaries: ArmSummary[],
  comparisons: ArmComparison[],
): string {
  const scenario = summaries[0]?.scenario ?? "?";
  const lines: string[] = [];

  lines.push(`# Cache Benchmark — \`${scenario}\` (${meta.provider} \`${meta.model}\`)`);
  lines.push("");
  lines.push(
    `Generated ${meta.generatedAt} · git \`${meta.gitSha}\` · Node ${meta.nodeVersion} · ` +
      `${meta.runsPerArm} run(s)/arm · temperature ${meta.temperature}`,
  );
  lines.push("");
  lines.push(
    "> Numbers are measured against the live provider API. Each arm runs the same " +
      "scenario; **naive** deliberately mutates the cached prefix every turn (the " +
      "anti-pattern the Cache Advisor flags), **halo** keeps a stable prefix.",
  );
  lines.push("");

  // ── Headline table ──
  lines.push("## Summary");
  lines.push("");
  lines.push(
    "| Arm | Warm hit-rate (mean ± sd) | Cold hit-rate | Cost/run (mean ± sd) | Warm TTFT p50 | Warm TTFT p95 |",
  );
  lines.push("|---|---|---|---|---|---|");
  for (const s of summaries) {
    lines.push(
      `| \`${s.arm}\` | ${pct(s.warmHitRate.mean)} ± ${pct(s.warmHitRate.stdev)} ` +
        `| ${pct(s.coldHitRate.mean)} ` +
        `| ${usd(s.costPerRun.mean)} ± ${usd(s.costPerRun.stdev)} ` +
        `| ${ms(s.ttftWarmMs.p50)} | ${ms(s.ttftWarmMs.p95)} |`,
    );
  }
  lines.push("");

  // ── Comparisons ──
  if (comparisons.length > 0) {
    lines.push("## vs. baseline");
    lines.push("");
    lines.push("| Arm | Baseline | Warm hit-rate gain | Cost reduction | Warm TTFT reduction |");
    lines.push("|---|---|---|---|---|");
    for (const c of comparisons) {
      lines.push(
        `| \`${c.arm}\` | \`${c.baseline}\` | +${pct(c.warmHitRateGain)} ` +
          `| ${c.costReduction === null ? "—" : pct(c.costReduction)} ` +
          `| ${c.ttftReduction === null ? "—" : pct(c.ttftReduction)} |`,
      );
    }
    lines.push("");
  }

  // ── Charts ──
  lines.push("## Warm cache hit-rate");
  lines.push("");
  const palette = ["#5db8a6", "#cc785c", "#6a8ec7", "#b58cd6"];
  lines.push(
    svgBarChart(
      `Warm hit-rate — ${scenario}`,
      summaries.map((s, i) => ({
        label: s.arm,
        value: s.warmHitRate.mean,
        color: palette[i % palette.length]!,
      })),
    ),
  );
  lines.push("");

  lines.push("## Token totals");
  lines.push("");
  lines.push("| Arm | Cache-hit tokens | Cache-miss tokens | Overall hit-rate |");
  lines.push("|---|---|---|---|");
  for (const s of summaries) {
    lines.push(
      `| \`${s.arm}\` | ${s.totalCacheHitTokens.toLocaleString()} ` +
        `| ${s.totalCacheMissTokens.toLocaleString()} | ${pct(s.overallHitRate)} |`,
    );
  }
  lines.push("");
  lines.push(
    "_Reproduce: see [benchmarks/README.md](./../../README.md). Raw per-call records " +
      "are in `raw.jsonl`; aggregates in `summary.json`._",
  );
  lines.push("");

  return lines.join("\n");
}
