import { describe, it, expect } from "vitest";
import { BasicRepair } from "../src/basic-repair.js";
import type { ToolCall } from "@halo-sdk/core";

describe("BasicRepair", () => {
  it("passes through valid JSON", () => {
    const repair = new BasicRepair();
    const calls: ToolCall[] = [
      {
        id: "call_1",
        type: "function",
        function: { name: "test", arguments: '{"key":"value"}' },
      },
    ];

    const result = repair.repair(calls, "");
    expect(result.fixed).toBe(0);
    expect(result.toolCalls).toEqual(calls);
  });

  it("fixes truncated JSON with missing closing brace", () => {
    const repair = new BasicRepair();
    const calls: ToolCall[] = [
      {
        id: "call_1",
        type: "function",
        function: { name: "test", arguments: '{"key":"value"' },
      },
    ];

    const result = repair.repair(calls, "");
    expect(result.fixed).toBe(1);
    // Should have added closing brace
    const fixed = result.toolCalls[0]!.function.arguments;
    expect(() => JSON.parse(fixed)).not.toThrow();
    expect(JSON.parse(fixed)).toEqual({ key: "value" });
  });

  it("fixes truncated JSON with missing closing bracket", () => {
    const repair = new BasicRepair();
    const calls: ToolCall[] = [
      {
        id: "call_1",
        type: "function",
        function: { name: "test", arguments: '["a","b"' },
      },
    ];

    const result = repair.repair(calls, "");
    expect(result.fixed).toBe(1);
    const fixed = result.toolCalls[0]!.function.arguments;
    expect(() => JSON.parse(fixed)).not.toThrow();
    expect(JSON.parse(fixed)).toEqual(["a", "b"]);
  });

  it("fixes truncated JSON with unterminated string", () => {
    const repair = new BasicRepair();
    const calls: ToolCall[] = [
      {
        id: "call_1",
        type: "function",
        function: { name: "test", arguments: '{"key":"unterminated' },
      },
    ];

    const result = repair.repair(calls, "");
    expect(result.fixed).toBe(1);
    const fixed = result.toolCalls[0]!.function.arguments;
    expect(() => JSON.parse(fixed)).not.toThrow();
  });

  it("does not modify unfixable JSON", () => {
    const repair = new BasicRepair();
    const raw = "not json at all!!!";
    const calls: ToolCall[] = [
      {
        id: "call_1",
        type: "function",
        function: { name: "test", arguments: raw },
      },
    ];

    const result = repair.repair(calls, "");
    expect(result.fixed).toBe(0);
    expect(result.toolCalls[0]!.function.arguments).toBe(raw);
  });

  it("handles empty arguments", () => {
    const repair = new BasicRepair();
    const calls: ToolCall[] = [
      {
        id: "call_1",
        type: "function",
        function: { name: "test", arguments: "" },
      },
    ];

    const result = repair.repair(calls, "");
    expect(result.fixed).toBe(0);
  });

  it("handles no tool calls", () => {
    const repair = new BasicRepair();
    const result = repair.repair([], "");
    expect(result.fixed).toBe(0);
    expect(result.toolCalls).toEqual([]);
  });

  // ── Scavenge ──

  it("scavenges a tool call leaked into the reasoning channel", () => {
    const repair = new BasicRepair();
    const reasoning = `I should call the tool: {"name":"get_weather","arguments":{"city":"Paris"}} now.`;
    const result = repair.repair([], "", reasoning);
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]!.function.name).toBe("get_weather");
    expect(JSON.parse(result.toolCalls[0]!.function.arguments)).toEqual({ city: "Paris" });
    expect(result.notes.some((n) => n.includes("scavenged"))).toBe(true);
  });

  it("scavenges from text only when no structured call was emitted", () => {
    const repair = new BasicRepair();
    const text = `Sure — here's an example: {"name":"demo","parameters":{"x":1}}`;
    const declared: ToolCall[] = [
      { id: "c1", type: "function", function: { name: "real", arguments: "{}" } },
    ];
    // A structured call exists → do NOT scavenge the illustrative JSON from text.
    expect(repair.repair(declared, text).toolCalls).toHaveLength(1);
    // No structured call → recover it.
    expect(repair.repair([], text).toolCalls).toHaveLength(1);
  });

  it("de-duplicates a scavenged call already present in tool_calls", () => {
    const repair = new BasicRepair();
    const calls: ToolCall[] = [
      { id: "c1", type: "function", function: { name: "f", arguments: '{"a":1}' } },
    ];
    const reasoning = `{"name":"f","arguments":{"a":1}}`;
    const result = repair.repair(calls, "", reasoning);
    expect(result.toolCalls).toHaveLength(1);
  });

  it("ignores text with no tool-call-shaped JSON", () => {
    const repair = new BasicRepair();
    const result = repair.repair([], "Just a normal answer with no tools.", "thinking out loud");
    expect(result.toolCalls).toEqual([]);
  });

  it("accepts string-form arguments in a scavenged call", () => {
    const repair = new BasicRepair();
    const reasoning = `{"name":"f","arguments":"{\\"k\\":2}"}`;
    const result = repair.repair([], "", reasoning);
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]!.function.arguments).toBe('{"k":2}');
  });
});
