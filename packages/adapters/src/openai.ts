import type { PricingInfo } from "@halo-sdk/core";
import { OpenAICompatibleAdapter } from "./openai-compatible.js";

/** OpenAI gpt-4o-mini pricing (USD per 1K tokens). Override via `pricing`. */
const DEFAULT_PRICING: PricingInfo = {
  inputPricePer1k: 0.00015,
  cachedInputPricePer1k: 0.000075,
};

export interface OpenAIAdapterOptions {
  apiKey: string;
  /** Defaults to `gpt-4o-mini`. */
  model?: string;
  /** Defaults to `https://api.openai.com/v1`. */
  baseUrl?: string;
  /** Optional org / project headers. */
  organization?: string;
  project?: string;
  pricing?: PricingInfo;
}

/**
 * Adapter for the OpenAI Chat Completions API.
 *
 * OpenAI caches prompt prefixes **implicitly** (≥1024-token prefixes,
 * reported via `usage.prompt_tokens_details.cached_tokens`) — so cache anchors
 * are used only for diagnostics, never sent on the wire. Supports tool use,
 * streaming, structured output, and vision.
 */
export class OpenAIAdapter extends OpenAICompatibleAdapter {
  constructor(opts: OpenAIAdapterOptions) {
    const headers: Record<string, string> = {};
    if (opts.organization) headers["OpenAI-Organization"] = opts.organization;
    if (opts.project) headers["OpenAI-Project"] = opts.project;

    super({
      apiKey: opts.apiKey,
      model: opts.model ?? "gpt-4o-mini",
      baseUrl: opts.baseUrl ?? "https://api.openai.com/v1",
      contextWindow: 128_000,
      capabilities: {
        toolUse: true,
        streaming: true,
        structuredOutput: true,
        vision: true,
        caching: { mode: "implicit" },
      },
      pricing: opts.pricing ?? DEFAULT_PRICING,
      headers,
    });
  }

  protected override _providerLabel(): string {
    return "OpenAI";
  }
}
