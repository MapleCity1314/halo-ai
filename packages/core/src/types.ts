/** Message roles in the OpenAI-compatible chat protocol. */
export type Role = "system" | "user" | "assistant" | "tool";

/** Where an image comes from. `file` paths are resolved via the sandbox. */
export type ImageSource =
  | { kind: "base64"; data: string }
  | { kind: "url"; url: string }
  | { kind: "file"; path: string };

/**
 * A structured piece of message content. Used when a message carries more than
 * plain text — images (vision), model reasoning/thinking, or nested tool output.
 *
 * `ChatMessage.content` accepts either a plain `string` (the common case, fully
 * backward-compatible) or an array of these parts. Use the helpers in
 * `content.ts` (`textOf`, `partsOf`, `estimateTokens`) to handle both forms.
 */
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image"; image: ImageSource; mimeType?: string; tokens?: number }
  | { type: "reasoning"; text: string; signature?: string; redacted?: boolean }
  | { type: "tool_result"; toolCallId: string; output: ContentPart[]; isError?: boolean };

/** A single message in the chat protocol. */
export interface ChatMessage {
  role: Role;
  /**
   * Message body. A plain `string` (text-only, the common case) or an array of
   * {@link ContentPart} for multimodal / reasoning / structured tool output.
   */
  content: string | ContentPart[];
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
  /** Hint to ContextStrategy: this message can be dropped first when truncating. */
  discardable?: boolean;
}

/** A tool call requested by the model. */
export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string; // JSON string
  };
}

/** A tool definition in OpenAI function-calling format. */
export interface ToolSpec {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>; // JSON Schema
  };
}

/**
 * A tool definition with an optional built-in execute function.
 * Pass `Record<string, ToolDefinition>` to `halo.session({ tools: {...} })`
 * and `execute` will be called automatically — no `onToolCall` needed.
 */
export interface ToolDefinition<TArgs = Record<string, unknown>> {
  description: string;
  parameters: Record<string, unknown>;
  /** If provided, run() calls this automatically when the model requests this tool. */
  execute?: (args: TArgs) => string | Promise<string>;
}

/** Structured output format. OpenAI-compatible. */
export interface ResponseFormat {
  type: "json_schema";
  json_schema: {
    name: string;
    schema: Record<string, unknown>;
    strict?: boolean;
  };
}

/** Token usage for a single model call. */
export interface Usage {
  promptTokens: number;
  completionTokens: number;

  /** Reasoning/thinking tokens, when the provider reports them separately. */
  reasoningTokens?: number;

  /** Only present when the adapter supports prefix caching. */
  caching?: {
    hitTokens: number;
    missTokens: number;
    hitRate: number;
    /**
     * Tokens written to the cache this call (a subset of `missTokens`). Explicit
     * providers (Anthropic `cache_creation_input_tokens`) bill these at a write
     * premium; used for net-savings accounting. Absent for implicit providers.
     */
    writeTokens?: number;
  };
}
