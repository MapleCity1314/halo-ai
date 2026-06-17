import { describe, it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HaloAgentImpl } from "../src/session-impl.js";
import { InMemoryStateStore, JsonlFileStore } from "../src/state-store.js";
import { MockAdapter, defaultUsage } from "./mock-adapter.js";

/** Adapter that answers plainly (no tool calls). */
function plainAdapter(reply = "ok"): MockAdapter {
  const a = new MockAdapter();
  a.chatFn = () => Promise.resolve({ content: reply, toolCalls: [], usage: defaultUsage });
  return a;
}

describe("StateStore session integration (WS-B4)", () => {
  it("appends each turn's messages to the store (write-ahead)", async () => {
    const store = new InMemoryStateStore();
    const agent = new HaloAgentImpl({
      adapter: plainAdapter(),
      system: "sys",
      store,
      storeKey: "c1",
    });

    await agent.generateText("first");
    await agent.generateText("second");

    const persisted = await store.load("c1");
    const roles = persisted.map((m) => m.role);
    // user, assistant, user, assistant
    expect(roles).toEqual(["user", "assistant", "user", "assistant"]);
    expect(persisted[0]!.content).toBe("first");
  });

  it("resumes a conversation on a fresh agent via restoreFromStore()", async () => {
    const store = new InMemoryStateStore();
    const a1 = new HaloAgentImpl({
      adapter: plainAdapter("a1"),
      system: "sys",
      store,
      storeKey: "k",
    });
    await a1.generateText("remember this");

    // New agent, same store + key → resume.
    const a2 = new HaloAgentImpl({
      adapter: plainAdapter("a2"),
      system: "sys",
      store,
      storeKey: "k",
    });
    await a2.restoreFromStore();

    const history = a2.snapshot().messages;
    expect(history.map((m) => m.content)).toContain("remember this");

    // Continuing appends beyond the restored log (no duplication).
    await a2.generateText("next");
    const persisted = await store.load("k");
    expect(persisted.map((m) => m.content)).toEqual(["remember this", "a1", "next", "a2"]);
  });

  it("survives a simulated crash mid-loop via JsonlFileStore + heal on resume", async () => {
    const dir = await mkdtemp(join(tmpdir(), "halo-wal-"));
    try {
      const store = new JsonlFileStore({ dir });
      // Simulate a crash: a previous process wrote a user turn + an assistant
      // tool-call but never the tool result (orphan).
      await store.append("sess", { role: "user", content: "do it" });
      await store.append("sess", {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "t1", type: "function", function: { name: "f", arguments: "{}" } }],
      });

      const agent = new HaloAgentImpl({
        adapter: plainAdapter("recovered"),
        system: "sys",
        store,
        storeKey: "sess",
      });
      await agent.restoreFromStore();

      // Heal filled the orphan tool call, so the next turn is valid and runs.
      const result = await agent.generateText("continue");
      expect(result.content).toBe("recovered");
      const msgs = agent.snapshot().messages;
      expect(msgs.some((m) => m.role === "tool" && m.tool_call_id === "t1")).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
