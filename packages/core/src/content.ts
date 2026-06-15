import type { ContentPart } from "./types.js";

/** Tokens charged for a single image when exact sizing is unavailable. */
const DEFAULT_IMAGE_TOKENS = 1_000;

/** Characters per token for the heuristic text estimate. */
const CHARS_PER_TOKEN = 4;

/**
 * A pluggable token counter. Install a real tokenizer (e.g. from
 * `@halo-sdk/tokenizer`) via {@link setTokenCounter} to replace the built-in
 * `chars / 4` heuristic with exact counts — important for accurate truncation
 * budgets and honest cache/cost numbers.
 */
export interface TokenCounter {
  /** Exact token count for a text string. */
  countText(text: string): number;
}

let _counter: TokenCounter | null = null;

/**
 * Install (or clear, with `null`) the process-wide token counter used by
 * {@link estimateTokens}. Returns the previous counter so callers can restore it.
 */
export function setTokenCounter(counter: TokenCounter | null): TokenCounter | null {
  const prev = _counter;
  _counter = counter;
  return prev;
}

/** Count text tokens via the installed counter, else the `chars / 4` heuristic. */
function countText(text: string): number {
  return _counter ? _counter.countText(text) : Math.ceil(text.length / CHARS_PER_TOKEN);
}

/**
 * Flatten message content to plain text.
 *
 * Text and reasoning parts are concatenated; tool-result parts are flattened
 * recursively; images contribute nothing. A plain `string` is returned as-is.
 * Use this in adapters for text-only providers (e.g. DeepSeek) so existing
 * string content flows through unchanged.
 */
export function textOf(content: string | ContentPart[]): string {
  if (typeof content === "string") return content;
  let out = "";
  for (const part of content) {
    switch (part.type) {
      case "text":
      case "reasoning":
        out += part.text;
        break;
      case "tool_result":
        out += textOf(part.output);
        break;
      case "image":
        break;
    }
  }
  return out;
}

/**
 * Normalize message content to an array of {@link ContentPart}.
 *
 * A plain `string` becomes a single `text` part (or `[]` when empty); an
 * existing parts array is returned unchanged. Use this in adapters for
 * multimodal providers (OpenAI/Anthropic/Gemini) to build the wire payload.
 */
export function partsOf(content: string | ContentPart[]): ContentPart[] {
  if (typeof content === "string") {
    return content.length > 0 ? [{ type: "text", text: content }] : [];
  }
  return content;
}

/**
 * Heuristic token estimate for message content.
 *
 * Text/reasoning ≈ `chars / 4`; images are tile-costed (their declared
 * `tokens`, else a flat default); tool results are summed recursively. This is
 * a cheap approximation used for context-window budgeting — swap in a real
 * tokenizer via `@halo-sdk/tokenizer` for exact accounting.
 */
export function estimateTokens(content: string | ContentPart[]): number {
  if (typeof content === "string") return countText(content);
  let total = 0;
  for (const part of content) {
    switch (part.type) {
      case "text":
      case "reasoning":
        total += countText(part.text);
        break;
      case "image":
        total += part.tokens ?? DEFAULT_IMAGE_TOKENS;
        break;
      case "tool_result":
        total += estimateTokens(part.output);
        break;
    }
  }
  return total;
}
