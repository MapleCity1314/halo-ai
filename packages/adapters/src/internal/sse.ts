/**
 * Read a Server-Sent Events response body and yield the raw payload of each
 * `data:` line (with the `data:` prefix and surrounding whitespace stripped).
 *
 * Non-data lines (`event:`, `id:`, comments, blank keep-alives) are skipped —
 * every provider we target carries the meaningful payload on `data:` lines and
 * encodes the frame type inside the JSON. Multi-line `data:` accumulation is not
 * needed for any of these providers (each frame is a single line).
 */
export async function* readSSE(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("data:")) continue;
        yield trimmed.slice(5).trimStart();
      }
    }
  } finally {
    reader.releaseLock();
  }
}
