/**
 * Artifact recorder. Writes a run's evidence under one directory:
 * - `raw.jsonl`     — one redacted record per (arm, run, turn).
 * - `meta.json`     — provenance (model, pricing, git SHA, Node, temperature).
 * - `summary.json`  — aggregated per-arm summaries + comparisons.
 * - `REPORT.md`     — the human-readable report.
 *
 * Snapshots/aggregates use the core `atomicWriteFile` (temp + rename); the
 * append-only `raw.jsonl` uses `appendFile`. Everything passes through redaction
 * first so a stray secret can never land on disk.
 */
import { atomicWriteFile } from "@halo-sdk/core";
import { redact, safeJson, redactString } from "./redact.js";
import type { TurnMetric } from "./metrics.js";

export interface RawRecord extends TurnMetric {
  arm: string;
  scenario: string;
  run: number;
}

export class Recorder {
  private _ensured = false;

  constructor(private readonly _dir: string) {}

  private async _ensure(): Promise<void> {
    if (this._ensured) return;
    const { mkdir } = await import("node:fs/promises");
    await mkdir(this._dir, { recursive: true });
    this._ensured = true;
  }

  async appendRaw(record: RawRecord): Promise<void> {
    await this._ensure();
    const { appendFile } = await import("node:fs/promises");
    await appendFile(`${this._dir}/raw.jsonl`, JSON.stringify(redact(record)) + "\n", "utf-8");
  }

  async writeMeta(meta: unknown): Promise<void> {
    await this._ensure();
    await atomicWriteFile(`${this._dir}/meta.json`, safeJson(meta));
  }

  async writeSummary(summary: unknown): Promise<void> {
    await this._ensure();
    await atomicWriteFile(`${this._dir}/summary.json`, safeJson(summary));
  }

  async writeReport(markdown: string): Promise<void> {
    await this._ensure();
    await atomicWriteFile(`${this._dir}/REPORT.md`, redactString(markdown));
  }

  get dir(): string {
    return this._dir;
  }
}
