import type { ToolCall, RepairStrategy, RepairResult } from "@halo-sdk/core";

/**
 * Repairs the two most common DeepSeek-style tool-call failure modes:
 *
 * 1. **Truncated JSON** — arguments cut off mid-structure (e.g. the model hit
 *    `max_tokens`). Closes dangling strings/brackets when the result parses.
 * 2. **Scavenge** — a tool call the model wrote into its *reasoning* or *text*
 *    channel as `{"name": ..., "arguments": ...}` but never emitted as a real
 *    `tool_calls` entry. These are recovered so the loop can still act on them.
 *
 * Scavenging from reasoning runs always (calls leak there often); scavenging
 * from the text channel runs only when the model emitted **no** structured tool
 * calls, to avoid mistaking an illustrative JSON snippet in a prose answer for a
 * real call. Recovered calls are de-duplicated against declared ones by
 * `name + arguments` signature.
 */
export class BasicRepair implements RepairStrategy {
  repair(toolCalls: ToolCall[], rawContent: string, reasoningContent?: string): RepairResult {
    const repaired: ToolCall[] = [];
    let fixed = 0;

    for (const call of toolCalls) {
      const args = call.function?.arguments ?? "";
      const fix = tryFixTruncatedJson(args);
      if (fix !== args) {
        fixed++;
        repaired.push({ ...call, function: { ...call.function, arguments: fix } });
      } else {
        repaired.push(call);
      }
    }

    // Scavenge calls the model leaked into text/reasoning.
    const seen = new Set(repaired.map((c) => `${c.function.name}:${c.function.arguments}`));
    const scavenged: ToolCall[] = [];
    scavenged.push(...scavengeToolCalls(reasoningContent ?? "", seen, scavenged.length));
    if (toolCalls.length === 0) {
      scavenged.push(...scavengeToolCalls(rawContent ?? "", seen, scavenged.length));
    }

    const notes: string[] = [];
    if (fixed > 0) notes.push(`fixed ${fixed} truncated JSON argument(s)`);
    if (scavenged.length > 0) notes.push(`scavenged ${scavenged.length} leaked tool call(s)`);

    return { toolCalls: [...repaired, ...scavenged], fixed, suppressed: 0, notes };
  }
}

/** Find `{"name": ..., "arguments"|"parameters": ...}` objects in free text. */
function scavengeToolCalls(text: string, seen: Set<string>, startIndex: number): ToolCall[] {
  if (!text || !text.includes('"name"')) return [];
  const out: ToolCall[] = [];
  for (const candidate of extractJsonObjects(text)) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(candidate) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (typeof parsed.name !== "string" || parsed.name.length === 0) continue;
    const rawArgs = parsed.arguments ?? parsed.parameters;
    let args: string;
    if (typeof rawArgs === "string") args = rawArgs;
    else if (rawArgs && typeof rawArgs === "object") args = JSON.stringify(rawArgs);
    else continue;

    const sig = `${parsed.name}:${args}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push({
      id: `scavenged_${startIndex + out.length}`,
      type: "function",
      function: { name: parsed.name, arguments: args },
    });
  }
  return out;
}

/** Extract balanced top-level `{...}` substrings (string/escape aware). */
function extractJsonObjects(text: string): string[] {
  const objects: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start >= 0) {
          objects.push(text.slice(start, i + 1));
          start = -1;
        }
      }
    }
  }
  return objects;
}

function tryFixTruncatedJson(raw: string): string {
  if (!raw || !raw.trim()) return raw;

  // Try direct parse first.
  try {
    JSON.parse(raw);
    return raw;
  } catch {
    /* needs fixing */
  }

  // Count unbalanced brackets and braces.
  let braces = 0;
  let brackets = 0;
  let inString = false;
  let escaped = false;

  for (const ch of raw) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "{") braces++;
    if (ch === "}") braces--;
    if (ch === "[") brackets++;
    if (ch === "]") brackets--;
  }

  // Also fix unterminated string.
  if (inString) {
    let fixed = raw;
    // Close the string before closing brackets.
    if (braces > 0 || brackets > 0) fixed += '"';
    while (braces > 0) {
      fixed += "}";
      braces--;
    }
    while (brackets > 0) {
      fixed += "]";
      brackets--;
    }
    return fixed;
  }

  let fixed = raw;
  while (braces > 0) {
    fixed += "}";
    braces--;
  }
  while (brackets > 0) {
    fixed += "]";
    brackets--;
  }

  // Verify the fix is valid JSON.
  try {
    JSON.parse(fixed);
    return fixed;
  } catch {
    return raw;
  }
}
