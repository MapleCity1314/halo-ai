import type { ChatMessage, ToolCall } from "./types.js";

// ── Context strategy ──

export interface ContextStrategy {
  /**
   * Prepare history for a context-limited send.
   *
   * `prefix` is READ-ONLY — strategies MUST NOT modify it.
   * Only `history` may be truncated / summarized.
   * This preserves the stable prefix for cache-hit guarantees.
   */
  prepare(
    prefix: ChatMessage[],
    history: ChatMessage[],
    ctxMax: number,
  ): {
    history: ChatMessage[];
    modified: boolean;
    summary?: string;
    droppedCount: number;
  };
}

// ── Repair strategy ──

export interface RepairResult {
  toolCalls: ToolCall[];
  fixed: number;
  suppressed: number;
  notes: string[];
}

export interface RepairStrategy {
  /**
   * Repair the model's tool calls before they are executed.
   *
   * @param toolCalls       The structured tool calls the adapter parsed.
   * @param rawContent      The assistant's text channel — may hide a tool call
   *                        the model wrote as prose instead of emitting natively.
   * @param reasoningContent The model's reasoning/thinking channel, if any — a
   *                        common place for a tool call to "leak" and never reach
   *                        `tool_calls`. Optional for backward compatibility.
   */
  repair(toolCalls: ToolCall[], rawContent: string, reasoningContent?: string): RepairResult;
}
