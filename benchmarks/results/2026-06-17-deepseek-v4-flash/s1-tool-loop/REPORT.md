# Cache Benchmark — `s1-tool-loop` (deepseek `deepseek-v4-flash`)

Generated 2026-06-17T09:39:15.231Z · git `4fdd83b` · Node v22.22.1 · 5 run(s)/arm · temperature 0

> Numbers are measured against the live provider API. Each arm runs the same scenario; **naive** deliberately mutates the cached prefix every turn (the anti-pattern the Cache Advisor flags), **halo** keeps a stable prefix.

## Summary

| Arm     | Warm hit-rate (mean ± sd) | Cold hit-rate | Cost/run (mean ± sd)  | Warm TTFT p50 | Warm TTFT p95 |
| ------- | ------------------------- | ------------- | --------------------- | ------------- | ------------- |
| `naive` | 35.8% ± 19.5%             | 46.8%         | $0.003312 ± $0.000055 | 1192ms        | 1693ms        |
| `halo`  | 86.7% ± 3.7%              | 88.1%         | $0.001619 ± $0.000022 | 1113ms        | 1552ms        |

## vs. baseline

| Arm    | Baseline | Warm hit-rate gain | Cost reduction | Warm TTFT reduction |
| ------ | -------- | ------------------ | -------------- | ------------------- |
| `halo` | `naive`  | +50.9%             | 51.1%          | 6.6%                |

## Warm cache hit-rate

<svg xmlns="http://www.w3.org/2000/svg" width="520" height="126" viewBox="0 0 520 126" role="img" aria-label="Warm hit-rate — s1-tool-loop">
  <text x="16" y="24" font-size="15" font-weight="600" fill="#222">Warm hit-rate — s1-tool-loop</text>
  <text x="140" y="57" text-anchor="end" font-size="13" fill="#444">naive</text>
  <rect x="150" y="40" width="310" height="26" rx="4" fill="#eee"/>
  <rect x="150" y="40" width="111.0" height="26" rx="4" fill="#5db8a6"/>
  <text x="266.96940974309194" y="57" font-size="12" fill="#444">35.8%</text>
  <text x="140" y="95" text-anchor="end" font-size="13" fill="#444">halo</text>
  <rect x="150" y="78" width="310" height="26" rx="4" fill="#eee"/>
  <rect x="150" y="78" width="268.8" height="26" rx="4" fill="#cc785c"/>
  <text x="424.7899159889748" y="95" font-size="12" fill="#444">86.7%</text>
</svg>

## Token totals

| Arm     | Cache-hit tokens | Cache-miss tokens | Overall hit-rate |
| ------- | ---------------- | ----------------- | ---------------- |
| `naive` | 34,304           | 52,438            | 39.5%            |
| `halo`  | 74,368           | 10,706            | 87.4%            |

_Reproduce: see [benchmarks/README.md](./../../README.md). Raw per-call records are in `raw.jsonl`; aggregates in `summary.json`._
