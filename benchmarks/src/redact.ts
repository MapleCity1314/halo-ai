/**
 * Defence-in-depth redaction for benchmark artifacts.
 *
 * Records written to disk hold only token counts and latencies — never request
 * headers — but a provider key must NEVER reach `results/`. This pass runs over
 * every object just before it is serialized and (a) drops keys whose name looks
 * secret-bearing and (b) masks any value that matches a known key shape. Cheap
 * insurance against a future code change that accidentally logs a raw request.
 */

const SECRET_KEY_NAMES = /^(authorization|api[-_]?key|apikey|secret|token|password|bearer)$/i;
// Provider key shapes: DeepSeek/OpenAI `sk-...`, Anthropic `sk-ant-...`, Google `AIza...`.
const SECRET_VALUE = /\b(sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{10,})\b/g;

/** Mask secret-looking substrings inside a string. */
export function redactString(s: string): string {
  return s.replace(SECRET_VALUE, "[REDACTED]");
}

/**
 * Deep-redact a JSON-serializable value: removes secret-named keys entirely and
 * masks secret-shaped string values. Returns a new structure; the input is not
 * mutated.
 */
export function redact<T>(value: T): T {
  return _redact(value) as T;
}

function _redact(value: unknown): unknown {
  if (typeof value === "string") return redactString(value);
  if (Array.isArray(value)) return value.map(_redact);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY_NAMES.test(k)) continue; // drop the whole field
      out[k] = _redact(v);
    }
    return out;
  }
  return value;
}

/** Serialize to JSON with redaction applied (pretty-printed). */
export function safeJson(value: unknown): string {
  return JSON.stringify(redact(value), null, 2);
}
