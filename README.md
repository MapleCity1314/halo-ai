# Halo AI SDK

<p align="left">
  <a href="https://github.com/halo-sdk/halo-ai/actions"><img src="https://github.com/halo-sdk/halo-ai/workflows/ci/badge.svg" alt="CI Status"></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-cc785c.svg" alt="License: MIT"></a>
  <a href="https://www.npmjs.com/package/@halo-sdk/core"><img src="https://img.shields.io/npm/v/@halo-sdk/core.svg?color=5db8a6" alt="NPM Version"></a>
</p>

**Halo** is a **cache-first agent framework** for building production-grade, low-latency AI agents. It leverages LLM providers' native prompt caching (DeepSeek, Anthropic, OpenAI, Gemini) to keep the system prompt, tool schemas, and stable context out of the bill on every turn of a multi-turn agentic loop.

**Measured, not promised.** In a live 10-turn tool-calling loop against DeepSeek, Halo's stable prefix holds an **86.7% warm cache hit-rate vs 35.8%** for a cache-hostile baseline — a **51% reduction in prompt cost**. Full methodology and reproducible numbers live in [`benchmarks/`](./benchmarks).

English | [简体中文](./docs/index.md)

---

## 🧠 Why Halo? (The Caching Bottleneck)

Most agent frameworks (like LangChain or LlamaIndex) treat LLM interactions as stateless API calls. In multi-turn agent loops (ReAct, Planning, Reflection), the entire context—including long system guidelines, complex tool schemas, and dialog history—is sent to the model repeatedly.

This causes two major issues in production:

1. **Redundant Cost**: You pay to re-evaluate the same system prompt and tools on every single turn.
2. **High Latency**: The Time-to-First-Token (TTFT) scales linearly with the size of the history as the model re-processes the prompt.

**Halo fixes this by locking a Stable Prefix.**

Halo compiles your system prompt, schemas, and stable context into a cacheable prefix. During the agent loop, Halo ensures the prompt structure matches the provider's alignment requirements perfectly, keeping the cache "hot."

---

## ✨ Key Features

- **⚡ Dynamic Prefix Caching**: Automatically compile and maintain the cached prefix across conversation turns, preserving prompt-cache hit rates — implicit (OpenAI/Gemini/DeepSeek) and explicit (Anthropic `cache_control` breakpoints) alike.
- **🔌 Multi-Model Adapters**: Cache-aware adapters for OpenAI, Anthropic, Gemini, DeepSeek, and any OpenAI-compatible endpoint under one unified SDK, with reasoning/thinking passthrough and vision.
- **🧠 Cache-aware RAG & Memory**: `@halo-sdk/rag` (sticky retrieval + append-only growth) and `@halo-sdk/memory` keep retrieved context and long-term facts _inside_ the warm prefix instead of busting it every turn.
- **🔬 Cache DX**: `inspect()` dry-runs the assembled prefix, the Cache Advisor flags anti-patterns (timestamps, UUIDs, per-user data), and the Cache Profiler grades your hit rate A–F — with savings reported **net of the write premium**.
- **📡 One observability spine**: a single typed `HaloEvent` stream feeds OpenTelemetry GenAI spans (`@halo-sdk/otel`), React hooks (`@halo-sdk/react`), and the cache-aware gateway (`@halo-sdk/gateway`).
- **🛟 Durable, fault-tolerant loops**: per-step error policies (`报错不中断`), crash-safe JSONL persistence (`StateStore`/`JsonlFileStore`) with `restoreFromStore()`, `snapshot()`/`restore()` checkpoints, a `LoopGuard` storm-breaker that detects repeated tool calls (and routes them to human-in-the-loop), and a computer-use screenshot strategy.
- **🩹 Self-Healing & Streaming**: repair truncated tool-call JSON and **scavenge** tool calls the model leaked into its text/reasoning channel; heal orphaned tool-call/result pairs on resume; fully stream thinking traces, tool-call parameters, and text to your frontend.

---

## 📊 Benchmarks (measured, reproducible)

Run against the **live DeepSeek API**, 5 repetitions, `temperature 0`. Each arm runs the same scenario; **naive** mutates the cached prefix every turn (the anti-pattern the Cache Advisor flags), **halo** keeps a stable prefix. Numbers carry run-to-run variance and provider pricing — see [`benchmarks/`](./benchmarks) for the SOP, raw records, and how to reproduce.

**S1 — 10-turn tool-calling loop** (`weather` + `calculator`):

| Arm                        | Warm hit-rate    | Cost / run   | Overall hit-rate |
| -------------------------- | ---------------- | ------------ | ---------------- |
| `naive` (cache-hostile)    | 35.8% ± 19.5%    | $0.00331     | 39.5%            |
| **`halo`** (stable prefix) | **86.7% ± 3.7%** | **$0.00162** | **87.4%**        |

→ **+50.9pp warm hit-rate, 51% lower prompt cost** vs the baseline.

**S2 — long conversation with cache-aware RAG**: `halo` holds **58.3%** warm hit-rate vs **10.7%** naive (**−34% cost**); `halo-fold` (summarize-and-append) stays within a point of `halo`, confirming cache-preserving context management doesn't bust the prefix.

> Reproduce: `cd benchmarks && cp .env.example .env` (add a key), then `pnpm bench --scenario s1-tool-loop --runs 5`.

---

## 💡 Smaller things, quietly load-bearing

Details that don't fit on a feature banner but matter in production:

- **Multi-tenant shared-prefix warming** — when many sessions/tenants share one system prompt + toolset, they hit a _single_ server-side cache entry. `SharedPrefixKeepAlive` reference-counts them so **one** `max_tokens: 1` ping keeps the prefix warm for all of them (keep-alive cost **O(1) instead of O(N)**), and stops when the last tenant leaves. Pair it with `StateStore`'s per-`storeKey` (per-tenant) persistence.
- **Adaptive keep-alive** — the warming ping asks for a single output token and is **skipped** when a real turn happened within the interval, so an active agent never pays for redundant pings.
- **Cache-safe human-in-the-loop** — the `approveToolCall` pause makes **no model call**, so waiting on a human approval doesn't cool the prefix cache.
- **Dead-segment telemetry** — `segmentTelemetry()` reports each cache segment's `assembles` vs `invalidations`, surfacing a RAG/memory block that re-fetches every turn and never earns its cache slot.
- **Honest savings** — cost accounting subtracts the cache-**write** premium (Anthropic ≈ 1.25× input), so the reported number stays truthful even below the break-even reuse count.
- **The Advisor lints your skills** — `analyzeSkill()` flags a timestamp / UUID / email in a `SKILL.md` frontmatter that would silently bust the cache for every agent that lists it.

---

## 📦 Monorepo Architecture

Halo is designed following the Unix philosophy—highly cohesive, modular packages:

```
┌──────────────────────────────────────────────────────────┐
│                     @halo-sdk/core                       │
│     Factory, Agent Loop, Message Log & Stable Prefix    │
└──────┬────────────┬────────────┬────────────┬───────────┘
       ▼            ▼            ▼            ▼
┌─────────────┐ ┌─────────────┐ ┌────────────┐ ┌──────────────┐
│  adapters   │ │ strategies  │ │   stream   │ │     mcp      │
│ OpenAI · An-│ │ Truncate &  │ │ SSE &      │ │ MCP server   │
│ thropic ·   │ │ Self-Repair │ │ DataStream │ │ tool bridge  │
│ Gemini · DS │ │             │ │            │ │              │
└─────────────┘ └─────────────┘ └────────────┘ └──────────────┘
                                               ┌──────────────┐
                                               │   sandbox    │
                                               │ Virtual &    │
                                               │ Container FS │
                                               └──────────────┘
```

- **`@halo-sdk/core`**: Core engine — `Halo` factory, `HaloAgent`, `StablePrefix`, `MessageLog`, tool system, skills, the `LoopGuard` storm-breaker, `healMessages` pair-healing, and the `StateStore`/`JsonlFileStore` durable backend.
- **`@halo-sdk/adapters`**: Model adapters — `OpenAIAdapter`, `AnthropicAdapter` (explicit `cache_control` breakpoints), `GeminiAdapter`, `DeepSeekAdapter`, and a generic `OpenAICompatibleAdapter`, all cache-aware, plus the `ModelAdapter` interface for custom providers.
- **`@halo-sdk/strategies`**: Pluggable context strategies — `TruncateStrategy`, `SummarizeAppendStrategy` (cache-preserving), `ComputerUseStrategy` (screenshot eviction), and `BasicRepair`.
- **`@halo-sdk/tokenizer`**: Pluggable token counters behind `estimateTokens` — `ApproxTokenizer` (dependency-free) and a lazy `gpt-tokenizer` backend.
- **`@halo-sdk/rag`**: Cache-aware retrieval — `CacheAwareRag` with sticky retrieval + append-only growth; runnable defaults (`HashEmbedder`, `MemoryVectorStore`, `VectorRetriever`) plus an `OpenAICompatibleEmbedder` and `Embedder`/`VectorStore` seams.
- **`@halo-sdk/memory`**: Cache-aware long-term memory — `MemoryStore` as an append-only prefix segment.
- **`@halo-sdk/gateway`**: Cache-aware AI gateway — `GatewayAdapter` with sticky routing + fallback chains, emitting `route` events.
- **`@halo-sdk/otel`**: Observability + resilience decorators — `withTelemetry` (OTel GenAI spans) and `withRetry`.
- **`@halo-sdk/react`**: Lightweight React hooks — `useCacheProfile`, `useCost`, `useLoopState`, `useApprovals`.
- **`@halo-sdk/eval`**: Cache cost benchmark (`benchmarkCache`/`compareCache`) + a thin behavioral-eval seam.
- **`@halo-sdk/stream`**: Streaming utilities — `toDataStream()` for SSE Responses compatible with Vercel AI SDK.
- **`@halo-sdk/mcp`**: MCP integration — bridge external MCP tools into Halo agents via `createMCPServer()`.
- **`@halo-sdk/sandbox`**: Secure filesystem + command execution — `VirtualSandbox` (cross-platform) and `ContainerSandbox` (Node.js).

See [docs/skills-authoring.md](docs/skills-authoring.md) for authoring cache-friendly Agent Skills.

---

## 🚀 Quick Start

### 1. Installation

```bash
# Clone the repository
git clone https://github.com/halo-sdk/halo-ai
cd halo-ai

# Bootstrap the monorepo (installs dependencies and builds packages)
pnpm setup
```

### 2. Configure Environment

Copy the example environment file and add your provider keys:

```bash
cp .env.example .env
```

Open `.env` and set your key (e.g. `DEEPSEEK_API_KEY` or `OPENAI_API_KEY`).

### 3. Usage Example

```ts
import { Halo, tool } from "@halo-sdk/core";
import { DeepSeekAdapter } from "@halo-sdk/adapters";

const halo = new Halo({
  adapter: new DeepSeekAdapter({ apiKey: process.env.DEEPSEEK_API_KEY! }),
});

const agent = halo.agent({
  messages: [{ role: "system", content: "You are a helpful weather assistant." }],
  tools: {
    weather: tool({
      description: "Get current weather for a city",
      parameters: {
        type: "object",
        properties: { city: { type: "string" } },
        required: ["city"],
      },
      execute: async ({ city }) => `Sunny, 22°C in ${city}`,
    }),
  },
});

const result = await agent.generateText("What's the weather in Paris?");
console.log(result.content);
// → "The weather in Paris is sunny, 22°C."

// Check cache savings
console.log(`Cache hit rate: ${(agent.stats.caching?.cacheHitRate ?? 0) * 100}%`);
```

---

## 🧩 Agent Skills

Halo ships first-party [Agent Skills](https://agentskills.io) that teach your coding agent (Claude Code, Cursor, …) how to build with Halo — so it writes cache-correct Halo code instead of guessing. They live in [`skills/`](./skills):

| Skill            | Teaches your agent to…                                                   |
| ---------------- | ------------------------------------------------------------------------ |
| `halo-sdk`       | build agents — tools, streaming, prefix caching, custom adapters, repair |
| `halo-mcp`       | bridge MCP servers into a Halo agent                                     |
| `halo-sandbox`   | give an agent filesystem / command-execution access                      |
| `halo-streaming` | wire streaming into Next.js / Express / `useChat`                        |
| `halo-subagent`  | spawn subagents for large or parallel tasks                              |

### Install (recommended)

Use the [`skills`](https://skills.sh) CLI — it fetches the `SKILL.md` files into `.agents/skills/` and writes a `skills-lock.json`:

```bash
# Add Halo's skills to your project
npx skills add MapleCity1314/halo-ai

# …or browse the catalog at https://skills.sh
```

### Author / extend

1. Edit a `SKILL.md` to define the skill's instructions (the body).
2. Set `name` + `description` in the frontmatter — keep them **stable**: they live in the cached prefix, so a timestamp or per-user value there busts the cache. Lint with `analyzeSkill()` — see [docs/skills-authoring.md](./docs/skills-authoring.md).
3. Publish: push to a repo (then `npx skills add <owner>/<repo>`), or host the file (then `npx skills add https://example.com/SKILL.md`).

> Building a Halo agent that loads skills at **runtime**? `discoverSkills({ directories: [...] })` parses these same `SKILL.md` files — including multi-line `>` (folded) and `|` (literal) block scalars — into the agent's cached prefix, with bodies loaded on demand via `loadSkill()`.

---

## 🛠️ Monorepo Scripts

We use [Turbo](https://turbo.build/) to manage our workspace build and test pipeline:

| Script             | Description                                                           |
| ------------------ | --------------------------------------------------------------------- |
| `pnpm setup`       | Installs all workspace dependencies and builds packages sequentially. |
| `pnpm build`       | Compiles all packages in parallel using Turborepo.                    |
| `pnpm test`        | Runs the Vitest test suite across all packages.                       |
| `pnpm dev`         | Starts development watch mode across packages.                        |
| `pnpm docs:dev`    | Launches the redesigned VitePress documentation site locally.         |
| `pnpm docs:build`  | Compiles the VitePress documentation site for production deployment.  |
| `pnpm example:dev` | Launches the Next.js App Router chat example application.             |
| `pnpm lint`        | Runs eslint and linter checks across all packages.                    |
| `pnpm format`      | Formats all code using prettier/eslint.                               |
| `pnpm clean`       | Cleans up builds, dist folders, and cache artifacts.                  |

---

## 📖 Documentation

Our documentation site features an elegant, editorial layout powered by VitePress:

- Local preview: `pnpm docs:dev` (runs on `http://localhost:5173`)
- Directory location: [`docs/`](./docs)

Inside the docs, you'll find deep dives into **Context Engineering**, **Multi-Provider Caching Lifecycles**, **Writing Custom Adapters**, and **Self-Healing Agent Loops**.

---

## 📄 License

MIT © [Halo AI SDK Authors](https://github.com/halo-sdk/halo-ai)
