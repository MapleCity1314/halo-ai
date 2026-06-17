import type { ChatMessage } from "./types.js";

/**
 * A single structural repair applied by {@link healMessages}.
 *
 * - `drop-orphan-result` — a `role: "tool"` message with no matching open tool
 *   call (or a duplicate) was removed.
 * - `fill-orphan-call` — an assistant `tool_calls` entry had no `role: "tool"`
 *   result before the block closed; a placeholder error result was inserted.
 */
export interface HealRepair {
  kind: "drop-orphan-result" | "fill-orphan-call";
  /** The tool_call_id involved. */
  toolCallId: string;
}

export interface HealResult {
  healed: ChatMessage[];
  repairs: HealRepair[];
}

const ORPHAN_RESULT = "ERROR: tool result had no matching tool call (removed by heal)";
const MISSING_RESULT = "ERROR: no tool result was recorded for this call (filled by heal)";

/**
 * Repair tool-call ↔ tool-result pairing in a message log.
 *
 * Providers reject a conversation where an assistant `tool_calls` block isn't
 * immediately followed by exactly one `role: "tool"` result per call id. A log
 * can violate that after a crash mid-loop, an external `hydrate()`, or a
 * truncated snapshot. This pass:
 *
 * 1. drops `role: "tool"` messages with no matching open call (orphan results), and
 * 2. inserts a placeholder error result for any declared call that never got one
 *    before the block closed (orphan calls).
 *
 * Pure and deterministic: a well-formed log is returned unchanged with zero
 * repairs, so it is safe to run on every send (idempotent, cache-stable). Shared
 * by `restore()` and the pre-send path.
 */
export function healMessages(messages: ChatMessage[]): HealResult {
  const healed: ChatMessage[] = [];
  const repairs: HealRepair[] = [];

  // Ids declared by the currently-open assistant tool_calls block, and which of
  // them already have a result.
  let expecting: string[] | null = null;
  let satisfied = new Set<string>();

  const closeBlock = (): void => {
    if (!expecting) return;
    for (const id of expecting) {
      if (!satisfied.has(id)) {
        healed.push({ role: "tool", tool_call_id: id, content: MISSING_RESULT });
        repairs.push({ kind: "fill-orphan-call", toolCallId: id });
      }
    }
    expecting = null;
    satisfied = new Set();
  };

  for (const msg of messages) {
    if (msg.role === "assistant" && msg.tool_calls && msg.tool_calls.length > 0) {
      closeBlock();
      healed.push(msg);
      expecting = msg.tool_calls.map((c) => c.id);
      satisfied = new Set();
    } else if (msg.role === "tool") {
      const id = msg.tool_call_id ?? "";
      if (expecting && expecting.includes(id) && !satisfied.has(id)) {
        healed.push(msg);
        satisfied.add(id);
      } else {
        repairs.push({ kind: "drop-orphan-result", toolCallId: id });
        // dropped
      }
    } else {
      // system / user / assistant-without-tool-calls — a new segment begins.
      closeBlock();
      healed.push(msg);
    }
  }
  closeBlock();

  return { healed, repairs };
}

export { ORPHAN_RESULT, MISSING_RESULT };
