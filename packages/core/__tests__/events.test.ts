import { describe, it, expect, afterEach } from "vitest";
import { HaloAgentImpl } from "../src/session-impl.js";
import { EventBus, setEventClock, type HaloEvent } from "../src/index.js";
import { MockAdapter, defaultUsage, sampleToolCall } from "./mock-adapter.js";

describe("EventBus", () => {
  it("fans out to observers and supports unsubscribe", () => {
    const bus = new EventBus();
    const seen: string[] = [];
    const off = bus.observe((e) => seen.push(e.type));
    bus.emit({ type: "turn:start", ts: 0, turn: 1 });
    off();
    bus.emit({ type: "turn:start", ts: 0, turn: 2 });
    expect(seen).toEqual(["turn:start"]);
    expect(bus.observerCount).toBe(0);
  });

  it("swallows observer exceptions", () => {
    const bus = new EventBus();
    bus.observe(() => {
      throw new Error("boom");
    });
    const seen: string[] = [];
    bus.observe((e) => seen.push(e.type));
    expect(() => bus.emit({ type: "turn:start", ts: 0, turn: 1 })).not.toThrow();
    expect(seen).toEqual(["turn:start"]);
  });

  it("events() async iterator yields buffered and live events", async () => {
    const bus = new EventBus();
    const it = bus.events();
    bus.emit({ type: "turn:start", ts: 1, turn: 1 }); // buffered
    const first = await it.next();
    expect((first.value as HaloEvent).type).toBe("turn:start");

    const pending = it.next(); // resolves on next emit
    bus.emit({ type: "turn:end", ts: 2, turn: 1, usage: defaultUsage });
    const second = await pending;
    expect((second.value as HaloEvent).type).toBe("turn:end");
    await it.return!();
  });
});

describe("HaloAgent S5 emissions", () => {
  afterEach(() => setEventClock(() => Date.now()));

  it("emits turn:start, cache:hit, cost, and turn:end for a chat turn", async () => {
    setEventClock(() => 123);
    const adapter = new MockAdapter();
    adapter.chatFn = async () => ({ content: "hi", toolCalls: [], usage: defaultUsage });
    const a = new HaloAgentImpl({ adapter, system: "sys" });
    const events: HaloEvent[] = [];
    a.observe((e) => events.push(e));
    await a.send("hello");

    const types = events.map((e) => e.type);
    expect(types).toContain("turn:start");
    expect(types).toContain("cache:hit");
    expect(types).toContain("cost");
    expect(types).toContain("turn:end");

    const cost = events.find((e) => e.type === "cost")!;
    expect(cost.ts).toBe(123);
    if (cost.type === "cost") expect(cost.estimatedUsd).not.toBeNull();
  });

  it("emits tool:call and tool:result during a tool loop", async () => {
    const adapter = new MockAdapter();
    let turn = 0;
    adapter.chatFn = async () => {
      turn++;
      return turn === 1
        ? { content: "", toolCalls: [sampleToolCall], usage: defaultUsage }
        : { content: "done", toolCalls: [], usage: defaultUsage };
    };
    const a = new HaloAgentImpl({
      adapter,
      system: "sys",
      tools: { get_weather: { description: "w", parameters: {}, execute: () => "sunny" } },
    });
    const events: HaloEvent[] = [];
    a.observe((e) => events.push(e));
    await a.generateText("weather?", { maxSteps: 3 });

    const call = events.find((e) => e.type === "tool:call");
    const result = events.find((e) => e.type === "tool:result");
    expect(call).toBeDefined();
    expect(result).toBeDefined();
    if (result?.type === "tool:result") {
      expect(result.output).toBe("sunny");
      expect(result.isError).toBe(false);
    }
  });

  it("bridges cache:miss onto the event stream", async () => {
    const adapter = new MockAdapter();
    let turn = 0;
    adapter.chatFn = async () => {
      turn++;
      return {
        content: "x",
        toolCalls: [],
        usage: {
          promptTokens: 100,
          completionTokens: 10,
          caching: { hitTokens: 0, missTokens: 100, hitRate: 0 },
        },
      };
    };
    const a = new HaloAgentImpl({ adapter, system: "sys" });
    const events: HaloEvent[] = [];
    a.observe((e) => events.push(e));
    await a.send("one");
    await a.send("two"); // turns > 1 triggers cache:miss emission
    expect(events.some((e) => e.type === "cache:miss")).toBe(true);
    expect(turn).toBe(2);
  });
});
