import { type ChatMessage, type ContextStrategy, estimateTokens, textOf } from "@halo-sdk/core";

/** Produce a compact summary string for a batch of messages being folded out. */
export type Summarizer = (messages: ChatMessage[]) => string;

export interface SummarizeAppendOptions {
  /** Token budget for the whole request. Default: 102_400 (80% of 128K). */
  maxTokens?: number;
  /** Role used for the synthesized summary message. Default: "user". */
  summaryRole?: "system" | "user" | "assistant";
  /** Custom (synchronous) summarizer. Default: a truncating digest of each message. */
  summarize?: Summarizer;
}

/**
 * Cache-preserving context management.
 *
 * The naive fix for an overflowing window — dropping messages from the middle —
 * silently busts the provider's prefix cache for *everything after the cut*,
 * every turn the window slides. {@link SummarizeAppendStrategy} instead folds
 * the oldest messages into a single, **stable** summary message kept at the
 * front of history, and lets the recent tail grow append-only. Folding happens
 * only when the budget is exceeded, so between folds the assembled
 * `[summary, ...recent]` region is byte-stable and the cache stays warm.
 *
 * The strategy is stateful across `prepare()` calls: the summary only ever
 * grows by appending newly-folded messages — it never re-summarizes from
 * scratch (which would change the prefix every turn and defeat the purpose).
 */
export class SummarizeAppendStrategy implements ContextStrategy {
  private readonly _maxTokens: number;
  private readonly _summaryRole: "system" | "user" | "assistant";
  private readonly _summarize: Summarizer;

  /** Accumulated summary of all folded-out messages (stable until the next fold). */
  private _summary = "";
  /** How many leading history messages have already been folded into `_summary`. */
  private _consumed = 0;

  constructor(opts?: SummarizeAppendOptions) {
    this._maxTokens = opts?.maxTokens ?? 102_400;
    this._summaryRole = opts?.summaryRole ?? "user";
    this._summarize = opts?.summarize ?? defaultSummarizer;
  }

  prepare(
    prefix: ChatMessage[],
    history: ChatMessage[],
    _ctxMax: number,
  ): { history: ChatMessage[]; modified: boolean; summary?: string; droppedCount: number } {
    const prefixTokens = prefix.reduce((sum, m) => sum + estimateTokens(m.content), 0);
    const budget = (this._maxTokens - prefixTokens) * 0.9;

    const summaryMsg = (): ChatMessage => ({
      role: this._summaryRole,
      content: `[Earlier conversation summarized]\n${this._summary}`,
      discardable: false,
    });

    // `_consumed` messages are already represented by the summary; only the
    // unsummarized tail counts toward the live budget (plus the summary itself).
    let tailStart = Math.min(this._consumed, history.length);

    const tailTokens = () =>
      history.slice(tailStart).reduce((sum, m) => sum + estimateTokens(m.content), 0) +
      (this._summary ? estimateTokens(summaryMsg().content) : 0);

    let folded = 0;
    // Fold the oldest unsummarized messages until the tail fits the budget.
    while (tailTokens() > budget && tailStart < history.length - 1) {
      const batch = [history[tailStart]!];
      const piece = this._summarize(batch);
      this._summary = this._summary ? `${this._summary}\n${piece}` : piece;
      tailStart++;
      this._consumed++;
      folded++;
    }

    if (folded === 0 && this._consumed === 0) {
      // Nothing folded ever — behave transparently.
      return { history, modified: false, droppedCount: 0 };
    }

    const out = this._summary
      ? [summaryMsg(), ...history.slice(tailStart)]
      : history.slice(tailStart);

    return {
      history: out,
      modified: folded > 0,
      summary: this._summary,
      droppedCount: this._consumed,
    };
  }
}

/** Default synchronous summarizer: a truncated, role-tagged digest. */
function defaultSummarizer(messages: ChatMessage[]): string {
  return messages
    .map((m) => {
      const text = textOf(m.content).replace(/\s+/g, " ").trim();
      const clipped = text.length > 200 ? `${text.slice(0, 200)}…` : text;
      return `- ${m.role}: ${clipped}`;
    })
    .join("\n");
}
