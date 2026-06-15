import { setTokenCounter, type TokenCounter } from "@halo-sdk/core";

/** A token counter for a piece of text. */
export interface Tokenizer {
  /** Number of tokens the given text encodes to. */
  count(text: string): number;
}

/**
 * A dependency-free, deterministic approximation of BPE tokenization.
 *
 * Far more accurate than the `chars / 4` default for punctuation- and
 * code-heavy text: it segments the string into letter runs, digit runs,
 * punctuation/symbols (and CJK), then costs each segment the way byte-pair
 * encoders tend to. Use this when you want a better estimate without pulling in
 * a real tokenizer dependency.
 */
export class ApproxTokenizer implements Tokenizer {
  count(text: string): number {
    if (!text) return 0;
    let total = 0;
    // Letter runs, digit runs, whitespace runs, or a single other char (punct/CJK/emoji).
    const re = /[A-Za-z]+|\d+|\s+|[^\sA-Za-z\d]/gu;
    for (const m of text.matchAll(re)) {
      const piece = m[0]!;
      const c = piece.charCodeAt(0);
      if (/\s/.test(piece)) continue; // whitespace merges into adjacent tokens
      if (c < 128 && /[A-Za-z]/.test(piece)) {
        total += Math.max(1, Math.ceil(piece.length / 4)); // ~4 chars/token
      } else if (/\d/.test(piece)) {
        total += Math.max(1, Math.ceil(piece.length / 3)); // digits pack ~3/token
      } else {
        total += 1; // each punctuation / CJK / symbol char ≈ 1 token
      }
    }
    return total;
  }
}

/**
 * Build a tokenizer backed by `gpt-tokenizer` (a pure-JS BPE implementation,
 * declared as an optional peer dependency). Loaded lazily so the dependency is
 * only required when this factory is called.
 *
 * @throws if `gpt-tokenizer` is not installed.
 */
export async function createGptTokenizer(): Promise<Tokenizer> {
  let mod: { encode?: (t: string) => number[]; default?: { encode?: (t: string) => number[] } };
  try {
    mod = (await import("gpt-tokenizer")) as typeof mod;
  } catch {
    throw new Error(
      "createGptTokenizer() requires the optional peer dependency 'gpt-tokenizer'. Install it: npm i gpt-tokenizer",
    );
  }
  const encode = mod.encode ?? mod.default?.encode;
  if (typeof encode !== "function") {
    throw new Error("gpt-tokenizer did not export an `encode` function.");
  }
  return { count: (text: string) => encode(text).length };
}

/**
 * Install a {@link Tokenizer} as the process-wide counter used by
 * `estimateTokens` in `@halo-sdk/core`. Returns the previously-installed
 * counter (or `null`) so it can be restored later.
 *
 * ```ts
 * import { ApproxTokenizer, installTokenizer } from "@halo-sdk/tokenizer";
 * installTokenizer(new ApproxTokenizer());
 * ```
 */
export function installTokenizer(tokenizer: Tokenizer): TokenCounter | null {
  return setTokenCounter({ countText: (text) => tokenizer.count(text) });
}

/** Remove any installed tokenizer, reverting `estimateTokens` to its heuristic. */
export function resetTokenizer(): void {
  setTokenCounter(null);
}
