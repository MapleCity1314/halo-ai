# Cache Benchmark — `s2-rag-growth` (deepseek `deepseek-v4-flash`)

Generated 2026-06-17T09:42:50.957Z · git `4fdd83b` · Node v22.22.1 · 3 run(s)/arm · temperature 0

> Numbers are measured against the live provider API. Each arm runs the same scenario; **naive** deliberately mutates the cached prefix every turn (the anti-pattern the Cache Advisor flags), **halo** keeps a stable prefix.

## Summary

| Arm         | Warm hit-rate (mean ± sd) | Cold hit-rate | Cost/run (mean ± sd)  | Warm TTFT p50 | Warm TTFT p95 |
| ----------- | ------------------------- | ------------- | --------------------- | ------------- | ------------- |
| `naive`     | 10.7% ± 20.4%             | 0.0%          | $0.002543 ± $0.000037 | 1186ms        | 1711ms        |
| `halo`      | 58.3% ± 12.5%             | 54.2%         | $0.001683 ± $0.000047 | 1258ms        | 1612ms        |
| `halo-fold` | 56.8% ± 14.1%             | 81.4%         | $0.001721 ± $0.000138 | 1109ms        | 1591ms        |

## vs. baseline

| Arm         | Baseline | Warm hit-rate gain | Cost reduction | Warm TTFT reduction |
| ----------- | -------- | ------------------ | -------------- | ------------------- |
| `halo`      | `naive`  | +47.6%             | 33.8%          | -6.1%               |
| `halo-fold` | `naive`  | +46.1%             | 32.3%          | 6.5%                |

## Warm cache hit-rate

<svg xmlns="http://www.w3.org/2000/svg" width="520" height="164" viewBox="0 0 520 164" role="img" aria-label="Warm hit-rate — s2-rag-growth">
  <text x="16" y="24" font-size="15" font-weight="600" fill="#222">Warm hit-rate — s2-rag-growth</text>
  <text x="140" y="57" text-anchor="end" font-size="13" fill="#444">naive</text>
  <rect x="150" y="40" width="310" height="26" rx="4" fill="#eee"/>
  <rect x="150" y="40" width="33.2" height="26" rx="4" fill="#5db8a6"/>
  <text x="189.16663250186573" y="57" font-size="12" fill="#444">10.7%</text>
  <text x="140" y="95" text-anchor="end" font-size="13" fill="#444">halo</text>
  <rect x="150" y="78" width="310" height="26" rx="4" fill="#eee"/>
  <rect x="150" y="78" width="180.7" height="26" rx="4" fill="#cc785c"/>
  <text x="336.6975533703157" y="95" font-size="12" fill="#444">58.3%</text>
  <text x="140" y="133" text-anchor="end" font-size="13" fill="#444">halo-fold</text>
  <rect x="150" y="116" width="310" height="26" rx="4" fill="#eee"/>
  <rect x="150" y="116" width="176.0" height="26" rx="4" fill="#6a8ec7"/>
  <text x="332.01464248805166" y="133" font-size="12" fill="#444">56.8%</text>
</svg>

## Token totals

| Arm         | Cache-hit tokens | Cache-miss tokens | Overall hit-rate |
| ----------- | ---------------- | ----------------- | ---------------- |
| `naive`     | 6,528            | 26,565            | 19.7%            |
| `halo`      | 19,072           | 13,760            | 58.1%            |
| `halo-fold` | 19,328           | 14,108            | 57.8%            |

_Reproduce: see [benchmarks/README.md](./../../README.md). Raw per-call records are in `raw.jsonl`; aggregates in `summary.json`._
