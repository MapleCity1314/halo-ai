import { describe, it, expect } from "vitest";
import { HaloAgentImpl } from "../src/session-impl.js";
import type { RepairStrategy, TurnChunk } from "../src/index.js";
import { MockAdapter, defaultUsage } from "./mock-adapter.js";

/** A repair that scavenges a `get_weather` call when the text carries a marker. */
function scavengingRepair(): {
  repair: RepairStrategy;
  seen: { toolCalls: number; reasoning?: string }[];
} {
  const seen: { toolCalls: number; reasoning?: string }[] = [];
  const repair: RepairStrategy = {
    repair(toolCalls, content, reasoning) {
      seen.push({ toolCalls: toolCalls.length, reasoning });
      if (toolCalls.length === 0 && content.includes("<<WEATHER>>")) {
        return {
          toolCalls: [
            {
              id: "scav_0",
              type: "function",
              function: { name: "get_weather", arguments: '{"city":"Paris"}' },
            },
          ],
          fixed: 0,
          suppressed: 0,
          notes: ["scavenged"],
        };
      }
      return { toolCalls, fixed: 0, suppressed: 0, notes: [] };
    },
  };
  return { repair, seen };
}

/** Two-step stream: step 1 leaks a call into text (no native tool call); step 2 answers. */
function leakyStream(): (params: unknown) => AsyncGenerator<TurnChunk> {
  let turn = 0;
  return async function* () {
    turn++;
    if (turn === 1) {
      yield { type: "text-delta", delta: "Let me check <<WEATHER>>" };
      yield { type: "done", usage: defaultUsage };
    } else {
      yield { type: "text-delta", delta: "It is sunny in Paris." };
      yield { type: "done", usage: defaultUsage };
    }
  };
}

describe("repair runs in the streaming tool loop (WS-B0/B3)", () => {
  it("scavenges a leaked tool call from streamed text and executes it", async () => {
    const adapter = new MockAdapter();
    adapter.streamFn = leakyStream();
    const { repair, seen } = scavengingRepair();

    let executedWith: Record<string, unknown> | null = null;
    const agent = new HaloAgentImpl({
      adapter,
      system: "sys",
      repair,
      tools: {
        get_weather: {
          description: "weather",
          parameters: {},
          execute: (args) => {
            executedWith = args;
            return "sunny";
          },
        },
      },
    });

    const stream = agent.streamText("weather in Paris?");
    for await (const _ of stream.toAsyncIterable()) {
      /* drain */
    }

    // The scavenged call was executed even though the adapter streamed no tool call.
    expect(executedWith).toEqual({ city: "Paris" });
    // Repair was invoked in the streaming path with the empty structured-call set.
    expect(seen[0]!.toolCalls).toBe(0);
    // A tool result for the scavenged call is now in the log (loop continued).
    const finalText = await stream.text;
    expect(finalText).toContain("sunny in Paris");
  });

  it("passes reasoning content to the repair strategy in streaming", async () => {
    const adapter = new MockAdapter();
    adapter.streamFn = async function* () {
      yield { type: "reasoning-delta", delta: "thinking" };
      yield { type: "reasoning-done", text: "hidden reasoning" };
      yield { type: "text-delta", delta: "done" };
      yield { type: "done", usage: defaultUsage };
    };
    const { repair, seen } = scavengingRepair();
    const agent = new HaloAgentImpl({ adapter, system: "sys", repair });

    for await (const _ of agent.streamText("hi").toAsyncIterable()) {
      /* drain */
    }
    expect(seen[0]!.reasoning).toBe("hidden reasoning");
  });
});
