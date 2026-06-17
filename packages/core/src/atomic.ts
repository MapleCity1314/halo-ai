/**
 * Crash-safe file writes for durable state (Node-only).
 *
 * The pattern: write the full payload to a temp sibling, then `rename` it over
 * the target. `rename` is atomic within a filesystem, so a process that crashes
 * mid-write never leaves a half-written target — a reader sees either the
 * complete previous bytes or the complete new bytes, never a torn file. Used by
 * {@link JsonlFileStore} for snapshots and by the benchmark recorder.
 *
 * Node APIs are loaded via dynamic `import("node:fs/promises")` so the module
 * stays out of browser bundles unless actually called (same convention the
 * session uses for skill loading).
 */

let _seq = 0;

/** Atomically replace `path`'s contents with `data` (temp write + rename). */
export async function atomicWriteFile(path: string, data: string): Promise<void> {
  // @nodeOnly
  const { writeFile, rename } = await import("node:fs/promises");
  const tmp = `${path}.tmp-${Date.now().toString(36)}-${(_seq++).toString(36)}`;
  await writeFile(tmp, data, "utf-8");
  await rename(tmp, path);
}

/**
 * Copy `path` to `path.bak` if it exists. Best-effort: a missing source is not
 * an error (first write has nothing to back up). Call before overwriting a
 * snapshot so the prior good copy survives a crash during the next write.
 */
export async function backupFile(path: string): Promise<void> {
  // @nodeOnly
  const { copyFile } = await import("node:fs/promises");
  try {
    await copyFile(path, `${path}.bak`);
  } catch {
    /* no prior file to back up — fine */
  }
}
