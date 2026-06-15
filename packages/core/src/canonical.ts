/**
 * Deterministic JSON serialization: object keys are emitted in sorted order at
 * every depth, so two semantically-equal objects that differ only in key order
 * (or, for tool lists, declaration order) produce the same string.
 *
 * Used for cache fingerprints so incidental reordering — a re-built tool record,
 * a reshuffled JSON-Schema — does not register as a spurious cache miss. Arrays
 * preserve order (it is significant); only object keys are normalized.
 */
export function stableStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    out[key] = canonicalize(obj[key]);
  }
  return out;
}
