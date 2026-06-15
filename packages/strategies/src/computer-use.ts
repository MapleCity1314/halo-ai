import { type ChatMessage, type ContextStrategy, type ContentPart, partsOf } from "@halo-sdk/core";

export interface ComputerUseOptions {
  /** How many of the most recent screenshots to keep as full images. Default 3. */
  keepLastImages?: number;
  /** Build the text stub that replaces an evicted screenshot. */
  stub?: (info: { messageIndex: number; imageIndex: number }) => string;
}

/**
 * Context strategy for computer-use / vision agent loops.
 *
 * A computer-use loop accretes a screenshot every step; keeping them all as
 * full images explodes the token budget and blows the context window. This
 * strategy keeps the **system + tools prefix untouched** (so it stays cached)
 * and trims only history: the last N screenshots stay as full images, older
 * ones are replaced with a cheap text stub and their message marked
 * `discardable` (so a downstream truncation drops them first).
 *
 * Text content in those messages is preserved — only the heavy image parts are
 * stubbed. Messages with no images are left untouched.
 */
export class ComputerUseStrategy implements ContextStrategy {
  private readonly _keep: number;
  private readonly _stub: (info: { messageIndex: number; imageIndex: number }) => string;

  constructor(opts?: ComputerUseOptions) {
    this._keep = opts?.keepLastImages ?? 3;
    this._stub =
      opts?.stub ??
      (({ messageIndex }) => `[screenshot omitted to save context — message #${messageIndex}]`);
  }

  prepare(
    _prefix: ChatMessage[],
    history: ChatMessage[],
    _ctxMax: number,
  ): { history: ChatMessage[]; modified: boolean; summary?: string; droppedCount: number } {
    // Locate every message that carries at least one image part.
    const imageMsgIdx: number[] = [];
    for (let i = 0; i < history.length; i++) {
      const parts = history[i]!.content;
      if (Array.isArray(parts) && parts.some((p) => p.type === "image")) {
        imageMsgIdx.push(i);
      }
    }

    if (imageMsgIdx.length <= this._keep) {
      return { history, modified: false, droppedCount: 0 };
    }

    // Keep the last N image-bearing messages intact; stub the rest.
    const stubBefore = new Set(imageMsgIdx.slice(0, imageMsgIdx.length - this._keep));
    let stubbed = 0;

    const out = history.map((msg, i) => {
      if (!stubBefore.has(i)) return msg;
      const parts = partsOf(msg.content);
      let imageIndex = 0;
      const next: ContentPart[] = parts.map((p) => {
        if (p.type === "image") {
          stubbed++;
          return { type: "text", text: this._stub({ messageIndex: i, imageIndex: imageIndex++ }) };
        }
        return p;
      });
      return { ...msg, content: next, discardable: true };
    });

    return { history: out, modified: stubbed > 0, droppedCount: stubbed };
  }
}
