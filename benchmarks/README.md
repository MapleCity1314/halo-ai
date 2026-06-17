# Halo Cache Benchmarks

Live, reproducible evidence for Halo's cache-first claims. This harness drives a
real provider (DeepSeek today; multi-provider-ready) through identical multi-turn
scenarios under different prefix-management arms and records the cache hit-rate,
cost, and time-to-first-token (TTFT) each turn.

> **Why it exists.** The README used to claim "~90% cost / ~80% latency" as a
> design target. This suite replaces that with numbers measured against the live
> API, recorded with full provenance so anyone can reproduce them.

---

## Quick start

```bash
# 1. From the repo root, build the packages the harness imports.
pnpm install
pnpm build

# 2. Provide a real key (git-ignored).
cp benchmarks/.env.example benchmarks/.env
#   edit benchmarks/.env → DEEPSEEK_API_KEY=sk-...

# 3. Run a scenario (from the benchmarks/ dir).
cd benchmarks
pnpm bench --scenario s1-tool-loop --runs 5
pnpm bench --scenario s2-rag-growth --runs 3
```

Artifacts land in `benchmarks/results/<date>-<model>/<scenario>/`.

### Flags

| Flag             | Default             | Meaning                                     |
| ---------------- | ------------------- | ------------------------------------------- |
| `--scenario`     | `s1-tool-loop`      | `s1-tool-loop` or `s2-rag-growth`           |
| `--runs`         | `5`                 | Repetitions per arm (for mean ± stdev)      |
| `--model`        | `deepseek-v4-flash` | DeepSeek model id                           |
| `--arms`         | per-scenario        | Comma list: `naive,halo,halo-fold`          |
| `--max-cost-usd` | `0.5`               | Hard spend cap — the run aborts if exceeded |
| `--temperature`  | `0`                 | Determinism                                 |
| `--max-steps`    | `6`                 | Max tool-loop steps per turn                |
| `--out`          | auto                | Override the output directory               |

---

## Methodology (SOP)

**Arms** — the only variable is how the cached prefix is treated:

- **`naive`** — re-sends with a _mutated_ prefix every turn (a per-turn nonce is
  injected into the system prompt). This simulates a stateless framework and is
  the exact anti-pattern the Cache Advisor flags. Expected hit-rate ≈ 0.
- **`halo`** — Halo's stable prefix, byte-identical across turns.
- **`halo-fold`** — stable prefix + `SummarizeAppendStrategy`, to show that
  cache-preserving context management keeps the prefix warm as history grows
  (used for the long `s2-rag-growth` scenario).

**Scenarios** — identical inputs/tools across arms (see `src/scenarios.ts`):

- **`s1-tool-loop`** — 10-turn agent loop with `weather` + `calculator` tools.
- **`s2-rag-growth`** — 10-turn conversation with a sticky cache-aware RAG
  segment and a small fold budget.

**Metrics, per turn** — cache hit/miss tokens and hit-rate, estimated USD (net of
any write premium), TTFT (time to first streamed token), and total wall-clock.
Tokens/cost come from the agent's `turn:end`/`cost` observability events (the
turn's _aggregate_ across tool-loop steps); TTFT/latency are timed locally.

**Rigor**

- Each (scenario, arm) runs `--runs` times; we report **mean ± sample stdev** for
  hit-rate and cost and **p50/p95** for TTFT.
- Turn 1 is the **cold start** (prefix write) and is reported separately so it
  never inflates the warm averages.
- `temperature 0` and a fixed turn script reduce run-to-run variance.
- A `--max-cost-usd` cap aborts the run if spend exceeds the budget (DeepSeek
  costs are tiny — the default 0.5 USD is generous).

**Provenance** — every run writes `meta.json` with the model, pricing snapshot,
git SHA, Node version, temperature, and total spend, so a number can always be
traced back to the exact code and conditions that produced it.

---

## Outputs

```
results/<date>-<model>/<scenario>/
├── meta.json      # provenance + pricing + total spend
├── raw.jsonl      # one redacted record per (arm, run, turn)
├── summary.json   # aggregated per-arm summaries + comparisons
└── REPORT.md      # human-readable tables + an SVG hit-rate chart
```

**Interpreting it** — the headline is the **warm hit-rate** and **cost
reduction** of `halo` vs `naive`. A high warm hit-rate on `halo` with `naive`
near 0 is the cache-first moat. Cold-start cost is paid once; everything after is
the steady state that matters for long agent loops.

---

## Security

- The key is read only from `benchmarks/.env`, which is git-ignored.
- Every record passes through `src/redact.ts` before disk: secret-named fields
  are dropped and key-shaped strings are masked. `raw.jsonl` contains only token
  counts and latencies.
- **Rotate any key that has ever been shared or pasted into a chat.**

---

## Reproducing other providers

The harness builds on the provider-agnostic `BenchmarkableAgent` surface, so
adding Anthropic/OpenAI/Gemini is a matter of constructing that adapter in
`src/run.ts` and supplying its key. Anthropic additionally exercises explicit
`cache_control` breakpoint allocation. Those arms are left runnable-on-demand
rather than run here, because only DeepSeek is exercised in the committed
results.

---

## Tests

`pnpm --filter @halo-bench/runner test` runs the **pure-function** tests (stats,
redaction, report rendering) with synthetic data — no network, safe in CI. The
live runner (`pnpm bench`) is never run in CI.
