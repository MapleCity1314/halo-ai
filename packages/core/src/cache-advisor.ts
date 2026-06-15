import { textOf } from "./content.js";
import type { ChatMessage, ToolSpec } from "./types.js";

/** A single cache anti-pattern finding. */
export interface CacheAdvice {
  severity: "error" | "warning";
  /** Where it was found, e.g. `system`, `tool:get_weather`, `fewshot[2]`. */
  location: string;
  /** Short machine-ish label for the pattern (e.g. `iso-timestamp`). */
  pattern: string;
  /** Human-readable explanation + fix. */
  message: string;
  /** The matched snippet (truncated) for context. */
  sample: string;
}

interface PatternRule {
  pattern: string;
  severity: "error" | "warning";
  regex: RegExp;
  message: string;
}

/**
 * Volatile substrings that, when embedded in the cached prefix (system prompt,
 * tool descriptions, few-shots), change the fingerprint every turn/user and
 * silently destroy the prefix cache. `error` = almost certainly per-turn churn;
 * `warning` = often per-user/per-request data.
 */
const RULES: PatternRule[] = [
  {
    pattern: "iso-timestamp",
    severity: "error",
    regex: /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/,
    message:
      "An ISO timestamp in the cached prefix changes every turn — move it into the volatile history.",
  },
  {
    pattern: "date",
    severity: "warning",
    regex: /\b\d{4}-\d{2}-\d{2}\b/,
    message:
      "A date in the cached prefix likely changes daily — inject it as a user message instead.",
  },
  {
    pattern: "uuid",
    severity: "error",
    regex: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
    message:
      "A UUID/request id in the cached prefix is per-request — it busts the cache every call.",
  },
  {
    pattern: "email",
    severity: "warning",
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
    message: "A user email in the cached prefix makes the prefix per-user — scope it to history.",
  },
  {
    pattern: "session-id",
    severity: "warning",
    regex: /\b(session|request|trace|correlation)[-_ ]?id\b/i,
    message:
      "A session/request id in the cached prefix is per-request — keep it out of the prefix.",
  },
  {
    pattern: "long-digit-run",
    severity: "warning",
    regex: /\b\d{10,}\b/,
    message:
      "A long numeric id (≥10 digits) in the cached prefix is often per-user/per-request — verify it is stable.",
  },
];

function scanText(text: string, location: string): CacheAdvice[] {
  const out: CacheAdvice[] = [];
  for (const rule of RULES) {
    const m = rule.regex.exec(text);
    if (m) {
      out.push({
        severity: rule.severity,
        location,
        pattern: rule.pattern,
        message: rule.message,
        sample: m[0].length > 60 ? `${m[0].slice(0, 60)}…` : m[0],
      });
    }
  }
  return out;
}

/**
 * Statically scan the assembled prefix (system + few-shots) and tool
 * descriptions for cache anti-patterns. Pure and synchronous — used by
 * `inspect()` and lintable in CI / the Skills Advisor.
 */
export function analyzePrefix(prefix: ChatMessage[], tools?: ToolSpec[]): CacheAdvice[] {
  const advice: CacheAdvice[] = [];

  let fewShotIdx = 0;
  for (const msg of prefix) {
    const location = msg.role === "system" ? "system" : `fewshot[${fewShotIdx++}]`;
    advice.push(...scanText(textOf(msg.content), location));
  }

  for (const tool of tools ?? []) {
    const name = tool.function.name;
    advice.push(...scanText(tool.function.description, `tool:${name}`));
    // Tool parameter descriptions also live in the cached prefix.
    advice.push(...scanText(JSON.stringify(tool.function.parameters), `tool:${name}:schema`));
  }

  return advice;
}

/**
 * Lint an Agent Skill's frontmatter for cache anti-patterns (WS-SKILLS).
 *
 * A skill's `name` + `description` are injected into the system prompt — i.e.
 * the **cached prefix** — so a timestamp, per-user id, or random string in
 * either silently busts the cache for every agent that lists the skill. Run
 * this in CI over your `SKILL.md` files. The skill *body* (loaded on demand) is
 * not cached and is not scanned here.
 */
export function analyzeSkill(skill: { name: string; description: string }): CacheAdvice[] {
  return [
    ...scanText(skill.name, `skill:${skill.name}:name`),
    ...scanText(skill.description, `skill:${skill.name}:description`),
  ];
}
