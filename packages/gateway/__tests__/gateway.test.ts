import { describe, it, expect } from "vitest";
import { GatewayAdapter } from "../src/index.js";
import type { ChatParams, HaloEvent, ModelAdapter, TurnChunk, Usage } from "@halo-sdk/core";

const usage: Usage = { promptTokens: 10, completionTokens: 5 };

function fakeAdapter(opts: {
  id: string;
  fail?: boolean;
  failStream?: boolean;
}): ModelAdapter & { calls: number } {
  return {
    calls: 0,
    modelId: opts.id,
    contextWindow: 1000,
    capabilities: { toolUse: true, streaming: true, caching: { mode: "implicit" } },
    pricing: { inputPricePer1k: 1, cachedInputPricePer1k: 0.1 },
    async chat(_p: ChatParams) {
      this.calls++;
      if (opts.fail) throw new Error(`${opts.id} down`);
      return { content: opts.id, toolCalls: [], usage };
    },
    async *stream(_p: ChatParams): AsyncGenerator<TurnChunk> {
      this.calls++;
      if (opts.failStream) throw new Error(`${opts.id} stream down`);
      yield { type: "text-delta", delta: opts.id };
      yield { type: "done", usage };
    },
  } as ModelAdapter & { calls: number };
}

describe("GatewayAdapter", () => {
  it("requires at least one route", () => {
    expect(() => new GatewayAdapter({ routes: [] })).toThrow();
  });

  it("routes to the primary and emits a sticky route event", async () => {
    const primary = fakeAdapter({ id: "a" });
    const events: HaloEvent[] = [];
    const gw = new GatewayAdapter({
      routes: [{ name: "a", adapter: primary }],
      onEvent: (e) => events.push(e),
    });
    const r = await gw.chat({ prefix: [], history: [] });
    expect(r.content).toBe("a");
    expect(events[0]).toMatchObject({ type: "route", provider: "a", reason: "sticky" });
  });

  it("falls back to the next provider on error", async () => {
    const a = fakeAdapter({ id: "a", fail: true });
    const b = fakeAdapter({ id: "b" });
    const events: HaloEvent[] = [];
    const gw = new GatewayAdapter({
      routes: [
        { name: "a", adapter: a },
        { name: "b", adapter: b },
      ],
      onEvent: (e) => events.push(e),
    });
    const r = await gw.chat({ prefix: [], history: [] });
    expect(r.content).toBe("b");
    expect(a.calls).toBe(1);
    expect(b.calls).toBe(1);
    const fallback = events.find((e) => e.type === "route" && e.provider === "b");
    expect(fallback).toBeDefined();
    if (fallback?.type === "route") expect(fallback.reason).toContain("fallback");
  });

  it("stays sticky on the provider that worked (keeps its cache warm)", async () => {
    const a = fakeAdapter({ id: "a", fail: true });
    const b = fakeAdapter({ id: "b" });
    const gw = new GatewayAdapter({
      routes: [
        { name: "a", adapter: a },
        { name: "b", adapter: b },
      ],
    });
    await gw.chat({ prefix: [], history: [] }); // a fails → b
    await gw.chat({ prefix: [], history: [] }); // should go straight to b now
    expect(a.calls).toBe(1); // not retried as primary
    expect(b.calls).toBe(2);
    expect(gw.modelId).toBe("b"); // preferred surfaces b's identity
  });

  it("throws when every provider fails", async () => {
    const gw = new GatewayAdapter({
      routes: [
        { name: "a", adapter: fakeAdapter({ id: "a", fail: true }) },
        { name: "b", adapter: fakeAdapter({ id: "b", fail: true }) },
      ],
    });
    await expect(gw.chat({ prefix: [], history: [] })).rejects.toThrow("b down");
  });

  it("falls back on a stream that errors before the first chunk", async () => {
    const a = fakeAdapter({ id: "a", failStream: true });
    const b = fakeAdapter({ id: "b" });
    const gw = new GatewayAdapter({
      routes: [
        { name: "a", adapter: a },
        { name: "b", adapter: b },
      ],
    });
    const chunks: TurnChunk[] = [];
    for await (const c of gw.stream({ prefix: [], history: [] })) chunks.push(c);
    expect(chunks.some((c) => c.type === "text-delta" && c.delta === "b")).toBe(true);
  });

  it("runs reserved middleware hooks", async () => {
    const calls: string[] = [];
    const gw = new GatewayAdapter({
      routes: [{ name: "a", adapter: fakeAdapter({ id: "a" }) }],
      middleware: {
        beforeRequest: ({ route }) => void calls.push(`before:${route.name}`),
        afterResponse: ({ route }) => void calls.push(`after:${route.name}`),
      },
    });
    await gw.chat({ prefix: [], history: [] });
    expect(calls).toEqual(["before:a", "after:a"]);
  });
});
