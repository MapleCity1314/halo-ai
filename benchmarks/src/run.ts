/**
 * Live cache-benchmark CLI.
 *
 *   pnpm bench --scenario s1-tool-loop --runs 5
 *   pnpm bench --scenario s2-rag-growth --runs 3 --model deepseek-v4-flash
 *
 * Requires a real `DEEPSEEK_API_KEY` in `benchmarks/.env` (git-ignored). Writes
 * evidence to `benchmarks/results/<date>-<model>/<scenario>/`. See README.md for
 * the full SOP.
 */
import "dotenv/config";
import { execSync } from "node:child_process";
import { DeepSeekAdapter } from "@halo-sdk/adapters";
import { SCENARIOS } from "./scenarios.js";
import { ARMS, defaultArms, type Arm } from "./arms.js";
import { Budget, runArm } from "./harness.js";
import { summarize, compareToBaseline, type RunMetrics, type ArmSummary } from "./metrics.js";
import { renderReport, type ReportMeta } from "./report.js";
import { Recorder } from "./record.js";

interface Args {
  scenario: string;
  runs: number;
  model: string;
  arms?: string[];
  maxCostUsd: number;
  temperature: number;
  maxSteps: number;
  out?: string;
}

function parseArgs(argv: string[]): Args {
  const get = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  return {
    scenario: get("--scenario") ?? "s1-tool-loop",
    runs: Number(get("--runs") ?? 5),
    model: get("--model") ?? "deepseek-v4-flash",
    arms: get("--arms")?.split(","),
    maxCostUsd: Number(get("--max-cost-usd") ?? 0.5),
    temperature: Number(get("--temperature") ?? 0),
    maxSteps: Number(get("--max-steps") ?? 6),
    out: get("--out"),
  };
}

function gitSha(): string {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf-8" }).trim();
  } catch {
    return "unknown";
  }
}

function dateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  const key = process.env.DEEPSEEK_API_KEY;
  if (!key || key.startsWith("sk-xxxx")) {
    console.error(
      "✗ DEEPSEEK_API_KEY missing or placeholder.\n" +
        "  Copy benchmarks/.env.example to benchmarks/.env and set a real key.",
    );
    process.exitCode = 1;
    return;
  }

  const scenario = SCENARIOS[args.scenario];
  if (!scenario) {
    console.error(
      `✗ unknown scenario "${args.scenario}". Known: ${Object.keys(SCENARIOS).join(", ")}`,
    );
    process.exitCode = 1;
    return;
  }

  const arms: Arm[] = args.arms
    ? args.arms.map((n) => {
        const a = ARMS[n];
        if (!a) throw new Error(`unknown arm "${n}". Known: ${Object.keys(ARMS).join(", ")}`);
        return a;
      })
    : defaultArms(scenario);

  const adapter = new DeepSeekAdapter({ apiKey: key, model: args.model });
  const outDir = args.out ?? `${process.cwd()}/results/${dateStamp()}-${args.model}/${scenario.id}`;
  const recorder = new Recorder(outDir);
  const budget = new Budget(args.maxCostUsd);

  console.log(
    `▶ scenario=${scenario.id} arms=[${arms.map((a) => a.name).join(", ")}] ` +
      `runs=${args.runs} model=${args.model} budget=$${args.maxCostUsd}`,
  );

  const byArm = new Map<string, RunMetrics[]>();
  let aborted = false;
  try {
    for (const arm of arms) {
      for (let run = 1; run <= args.runs; run++) {
        const rm = await runArm(adapter, scenario, arm, run, {
          temperature: args.temperature,
          maxSteps: args.maxSteps,
          budget,
          onTurn: (r, t) => {
            void recorder.appendRaw({ arm: arm.name, scenario: scenario.id, run: r, ...t });
          },
        });
        const list = byArm.get(arm.name) ?? [];
        list.push(rm);
        byArm.set(arm.name, list);
        const warm = rm.turns.filter((t) => !t.coldStart);
        const warmHit = warm.length ? warm.reduce((s, t) => s + t.hitRate, 0) / warm.length : 0;
        console.log(
          `  ${arm.name} run ${run}/${args.runs}: warm hit-rate ${(warmHit * 100).toFixed(1)}% ` +
            `· spent $${budget.spent.toFixed(4)}`,
        );
      }
    }
  } catch (err) {
    aborted = true;
    console.error(`! run halted: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Aggregate whatever completed.
  const summaries: ArmSummary[] = [];
  for (const arm of arms) {
    const runs = byArm.get(arm.name);
    if (runs && runs.length > 0) summaries.push(summarize(runs));
  }
  if (summaries.length === 0) {
    console.error("✗ no completed runs to summarize.");
    process.exitCode = 1;
    return;
  }

  const baseline = summaries.find((s) => s.arm === "naive");
  const comparisons = baseline
    ? summaries.filter((s) => s.arm !== "naive").map((s) => compareToBaseline(s, baseline))
    : [];

  const meta: ReportMeta = {
    model: args.model,
    provider: "deepseek",
    runsPerArm: args.runs,
    generatedAt: new Date().toISOString(),
    gitSha: gitSha(),
    nodeVersion: process.version,
    temperature: args.temperature,
  };

  await recorder.writeMeta({
    ...meta,
    aborted,
    totalSpentUsd: budget.spent,
    pricing: adapter.pricing,
    scenario: { id: scenario.id, description: scenario.description, turns: scenario.turns.length },
  });
  await recorder.writeSummary({ meta, summaries, comparisons });
  await recorder.writeReport(renderReport(meta, summaries, comparisons));

  console.log(`\n✓ wrote ${recorder.dir}`);
  for (const c of comparisons) {
    console.log(
      `  ${c.arm} vs ${c.baseline}: +${(c.warmHitRateGain * 100).toFixed(1)}pp hit-rate, ` +
        `${c.costReduction === null ? "—" : (c.costReduction * 100).toFixed(1) + "% cheaper"}, ` +
        `${c.ttftReduction === null ? "—" : (c.ttftReduction * 100).toFixed(1) + "% faster TTFT"}`,
    );
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
