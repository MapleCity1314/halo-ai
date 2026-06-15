import { CacheProfiler, type CacheProfile, type Observer } from "@halo-sdk/core";

// ── Cache cost benchmark (the differentiated "evidence") ──

/** The minimal agent surface the benchmark drives. `HaloAgent` satisfies it. */
export interface BenchmarkableAgent {
  observe(fn: Observer): () => void;
  generateText(input: string): Promise<unknown>;
}

export interface CacheBenchmarkResult extends CacheProfile {
  /** Wall-clock duration of the run in ms. */
  durationMs: number;
  /** Inputs that were run, in order. */
  inputs: number;
}

/**
 * Drive an agent through a multi-turn scenario and measure the prefix-cache
 * moat: hit rate, token split, estimated spend, and an A–F grade. This is the
 * internal *evidence* benchmark — it proves the cost/latency claims, it is not a
 * behavioral quality eval (see {@link runEvalCases} + promptfoo for that).
 */
export async function benchmarkCache(
  agent: BenchmarkableAgent,
  inputs: string[],
  opts?: { now?: () => number },
): Promise<CacheBenchmarkResult> {
  const now = opts?.now ?? (() => Date.now());
  const profiler = new CacheProfiler();
  const off = agent.observe(profiler.observe);
  const start = now();
  try {
    for (const input of inputs) {
      await agent.generateText(input);
    }
  } finally {
    off();
  }
  return { ...profiler.report(), durationMs: now() - start, inputs: inputs.length };
}

/**
 * Compare two strategies (e.g. truncate vs. summarize-append) by running the
 * same scenario through two agent factories and reporting both cache profiles.
 * Used to demonstrate that cache-preserving context management retains hit-rate
 * where naive truncation collapses it.
 */
export async function compareCache(
  scenario: string[],
  a: { name: string; agent: BenchmarkableAgent },
  b: { name: string; agent: BenchmarkableAgent },
  opts?: { now?: () => number },
): Promise<{ [name: string]: CacheBenchmarkResult }> {
  const ra = await benchmarkCache(a.agent, scenario, opts);
  const rb = await benchmarkCache(b.agent, scenario, opts);
  return { [a.name]: ra, [b.name]: rb };
}

// ── Behavioral eval seam ──

/**
 * A behavioral test case. This package ships only a thin harness — for richer
 * behavioral/quality evaluation (LLM-as-judge, datasets, regression gates)
 * point a real tool like **promptfoo** or **vitest** at your agent. Halo's
 * differentiated contribution is the cache benchmark above, not a generic eval.
 */
export interface EvalCase {
  name: string;
  input: string;
  /** Return true if the output passes. */
  assert: (output: string) => boolean | Promise<boolean>;
}

export interface EvalCaseResult {
  name: string;
  passed: boolean;
  output: string;
  error?: string;
}

export interface EvalRunReport {
  results: EvalCaseResult[];
  passed: number;
  total: number;
}

/** Run behavioral cases against an agent and tally pass/fail. */
export async function runEvalCases(
  agent: { generateText(input: string): Promise<{ content: string }> },
  cases: EvalCase[],
): Promise<EvalRunReport> {
  const results: EvalCaseResult[] = [];
  for (const c of cases) {
    try {
      const { content } = await agent.generateText(c.input);
      const passed = await c.assert(content);
      results.push({ name: c.name, passed, output: content });
    } catch (err: unknown) {
      results.push({
        name: c.name,
        passed: false,
        output: "",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { results, passed: results.filter((r) => r.passed).length, total: results.length };
}
