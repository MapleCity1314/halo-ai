# Halo AI SDK

<p align="left">
  <a href="https://github.com/halo-sdk/halo-ai/actions"><img src="https://github.com/halo-sdk/halo-ai/workflows/ci/badge.svg" alt="CI Status"></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-cc785c.svg" alt="License: MIT"></a>
  <a href="https://www.npmjs.com/package/@halo-sdk/core"><img src="https://img.shields.io/npm/v/@halo-sdk/core.svg?color=5db8a6" alt="NPM Version"></a>
</p>

**Halo** is the first **Cache-First Agent Framework** designed to build production-grade, ultra-low-latency AI agents. By leveraging LLM providers' native prompt caching features (like DeepSeek and Anthropic), Halo achieves up to a **90% reduction in token costs** and an **80% reduction in response latency** (TTFT) during multi-turn agentic loops.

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
- **🛟 Durable, fault-tolerant loops**: per-step error policies (`报错不中断`), `snapshot()`/`restore()` checkpoints, human-in-the-loop approval gates, and a computer-use screenshot strategy.
- **🩹 Self-Healing & Streaming**: repair malformed tool calls on the fly; fully stream thinking traces, tool-call parameters, and text to your frontend.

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

- **`@halo-sdk/core`**: Core engine — `Halo` factory, `HaloAgent`, `StablePrefix`, `MessageLog`, tool system, and skills.
- **`@halo-sdk/adapters`**: Model adapters — `OpenAIAdapter`, `AnthropicAdapter` (explicit `cache_control` breakpoints), `GeminiAdapter`, `DeepSeekAdapter`, and a generic `OpenAICompatibleAdapter`, all cache-aware, plus the `ModelAdapter` interface for custom providers.
- **`@halo-sdk/strategies`**: Pluggable context strategies — `TruncateStrategy`, `SummarizeAppendStrategy` (cache-preserving), `ComputerUseStrategy` (screenshot eviction), and `BasicRepair`.
- **`@halo-sdk/tokenizer`**: Pluggable token counters behind `estimateTokens` — `ApproxTokenizer` (dependency-free) and a lazy `gpt-tokenizer` backend.
- **`@halo-sdk/rag`**: Cache-aware retrieval — `CacheAwareRag` with sticky retrieval + append-only growth; `Embedder`/`VectorStore` seams.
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
