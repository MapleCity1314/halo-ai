import type { ChatMessage } from "./types.js";
import type { AgentSnapshot } from "./session.js";
import { atomicWriteFile, backupFile } from "./atomic.js";

/**
 * A pluggable durability backend for resumable agent loops.
 *
 * Unlike a hardcoded session-file path, a `StateStore` is **injected** and keyed
 * by an arbitrary `key`, so the same store can hold many conversations and the
 * key can be scoped per-tenant / per-cache-key. The session writes each turn's
 * messages via {@link append} (a crash-safe write-ahead log) and an occasional
 * full {@link snapshot}; on resume it {@link load}s the log or
 * {@link loadSnapshot}s the checkpoint.
 */
export interface StateStore {
  /** Append one message to the durable log for `key` (write-ahead, crash-safe). */
  append(key: string, message: ChatMessage): Promise<void>;
  /** Load the full message log for `key` in append order (empty array if none). */
  load(key: string): Promise<ChatMessage[]>;
  /** Persist a full {@link AgentSnapshot} for `key` (atomically, with a backup). */
  snapshot(key: string, snapshot: AgentSnapshot): Promise<void>;
  /** Load the last snapshot for `key`, or `null` if none exists. */
  loadSnapshot(key: string): Promise<AgentSnapshot | null>;
}

/**
 * In-memory {@link StateStore} — no persistence across processes. Useful for
 * tests and for callers that want the durable-loop API shape without disk I/O.
 */
export class InMemoryStateStore implements StateStore {
  private _logs = new Map<string, ChatMessage[]>();
  private _snaps = new Map<string, AgentSnapshot>();

  append(key: string, message: ChatMessage): Promise<void> {
    const log = this._logs.get(key) ?? [];
    log.push(message);
    this._logs.set(key, log);
    return Promise.resolve();
  }

  load(key: string): Promise<ChatMessage[]> {
    return Promise.resolve((this._logs.get(key) ?? []).map((m) => ({ ...m })));
  }

  snapshot(key: string, snapshot: AgentSnapshot): Promise<void> {
    this._snaps.set(key, structuredClone(snapshot));
    return Promise.resolve();
  }

  loadSnapshot(key: string): Promise<AgentSnapshot | null> {
    const s = this._snaps.get(key);
    return Promise.resolve(s ? structuredClone(s) : null);
  }
}

/**
 * Crash-safe JSONL {@link StateStore} backed by the filesystem (Node-only).
 *
 * Per key it maintains two files under `dir`:
 * - `<key>.jsonl` — the append-only log; one JSON message per line. Appends use
 *   `appendFile`, so an interrupted write can at worst leave a torn final line,
 *   which {@link load} silently drops (every prior line is intact).
 * - `<key>.snapshot.json` — the latest full checkpoint, written atomically
 *   (temp + rename) with a `.bak` of the previous good copy.
 *
 * Keys are sanitized to a safe filename, so they can't escape `dir`.
 */
export class JsonlFileStore implements StateStore {
  private _dir: string;
  private _ensured = false;

  constructor(opts: { dir: string }) {
    this._dir = opts.dir.replace(/[/\\]+$/, "");
  }

  async append(key: string, message: ChatMessage): Promise<void> {
    await this._ensureDir();
    // @nodeOnly
    const { appendFile } = await import("node:fs/promises");
    await appendFile(this._logPath(key), JSON.stringify(message) + "\n", "utf-8");
  }

  async load(key: string): Promise<ChatMessage[]> {
    // @nodeOnly
    const { readFile } = await import("node:fs/promises");
    let raw: string;
    try {
      raw = await readFile(this._logPath(key), "utf-8");
    } catch {
      return [];
    }
    const out: ChatMessage[] = [];
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        out.push(JSON.parse(trimmed) as ChatMessage);
      } catch {
        // A torn final line from an interrupted append — drop it. Earlier lines
        // are complete, so the recovered log is a valid prefix of the original.
      }
    }
    return out;
  }

  async snapshot(key: string, snapshot: AgentSnapshot): Promise<void> {
    await this._ensureDir();
    const path = this._snapshotPath(key);
    await backupFile(path);
    await atomicWriteFile(path, JSON.stringify(snapshot));
  }

  async loadSnapshot(key: string): Promise<AgentSnapshot | null> {
    // @nodeOnly
    const { readFile } = await import("node:fs/promises");
    try {
      const raw = await readFile(this._snapshotPath(key), "utf-8");
      return JSON.parse(raw) as AgentSnapshot;
    } catch {
      return null;
    }
  }

  private async _ensureDir(): Promise<void> {
    if (this._ensured) return;
    // @nodeOnly
    const { mkdir } = await import("node:fs/promises");
    await mkdir(this._dir, { recursive: true });
    this._ensured = true;
  }

  private _safeKey(key: string): string {
    const safe = key.replace(/[^a-zA-Z0-9_-]/g, "_");
    return safe.length > 0 ? safe : "default";
  }

  private _logPath(key: string): string {
    return `${this._dir}/${this._safeKey(key)}.jsonl`;
  }

  private _snapshotPath(key: string): string {
    return `${this._dir}/${this._safeKey(key)}.snapshot.json`;
  }
}
