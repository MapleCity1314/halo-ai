import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, appendFile, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryStateStore, JsonlFileStore } from "../src/state-store.js";
import { atomicWriteFile, backupFile } from "../src/atomic.js";
import type { ChatMessage } from "../src/types.js";
import type { AgentSnapshot } from "../src/session.js";

const snap = (messages: ChatMessage[]): AgentSnapshot => ({
  version: 1,
  messages,
  prefixFingerprint: "fp-1",
  stats: { turns: 1, totalPromptTokens: 10, totalCompletionTokens: 5 },
});

describe("InMemoryStateStore", () => {
  it("append + load round-trips message order", async () => {
    const store = new InMemoryStateStore();
    await store.append("k", { role: "user", content: "a" });
    await store.append("k", { role: "assistant", content: "b" });
    expect((await store.load("k")).map((m) => m.content)).toEqual(["a", "b"]);
  });

  it("keys are isolated", async () => {
    const store = new InMemoryStateStore();
    await store.append("k1", { role: "user", content: "a" });
    expect(await store.load("k2")).toEqual([]);
  });

  it("load returns copies (caller mutation does not corrupt the store)", async () => {
    const store = new InMemoryStateStore();
    await store.append("k", { role: "user", content: "a" });
    const loaded = await store.load("k");
    loaded[0]!.content = "mutated";
    expect((await store.load("k"))[0]!.content).toBe("a");
  });

  it("snapshot + loadSnapshot round-trips; missing returns null", async () => {
    const store = new InMemoryStateStore();
    expect(await store.loadSnapshot("k")).toBeNull();
    await store.snapshot("k", snap([{ role: "user", content: "x" }]));
    const got = await store.loadSnapshot("k");
    expect(got?.messages[0]!.content).toBe("x");
    expect(got?.prefixFingerprint).toBe("fp-1");
  });
});

describe("JsonlFileStore", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "halo-store-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("append + load round-trips across a fresh store instance (persistence)", async () => {
    const a = new JsonlFileStore({ dir });
    await a.append("conv", { role: "user", content: "hello" });
    await a.append("conv", { role: "assistant", content: "hi" });

    // A brand-new instance must see the persisted log.
    const b = new JsonlFileStore({ dir });
    expect((await b.load("conv")).map((m) => m.content)).toEqual(["hello", "hi"]);
  });

  it("load drops a torn final line (crash-safe recovery)", async () => {
    const store = new JsonlFileStore({ dir });
    await store.append("conv", { role: "user", content: "ok" });
    // Simulate a crash mid-append: a partial, unterminated JSON line.
    await appendFile(join(dir, "conv.jsonl"), '{"role":"assistant","content":"tor', "utf-8");

    const loaded = await store.load("conv");
    expect(loaded.map((m) => m.content)).toEqual(["ok"]);
  });

  it("load returns [] for an unknown key", async () => {
    const store = new JsonlFileStore({ dir });
    expect(await store.load("nope")).toEqual([]);
  });

  it("snapshot writes atomically and keeps a .bak of the prior copy", async () => {
    const store = new JsonlFileStore({ dir });
    await store.snapshot("conv", snap([{ role: "user", content: "v1" }]));
    await store.snapshot("conv", snap([{ role: "user", content: "v2" }]));

    expect((await store.loadSnapshot("conv"))?.messages[0]!.content).toBe("v2");
    const files = await readdir(dir);
    expect(files).toContain("conv.snapshot.json.bak");
  });

  it("sanitizes keys so they cannot escape the directory", async () => {
    const store = new JsonlFileStore({ dir });
    await store.append("../../etc/passwd", { role: "user", content: "x" });
    const files = await readdir(dir);
    // Every produced file stays inside `dir` with a sanitized name.
    expect(files.every((f) => !f.includes("/") && !f.includes("\\"))).toBe(true);
    expect((await store.load("../../etc/passwd")).map((m) => m.content)).toEqual(["x"]);
  });
});

describe("atomicWriteFile / backupFile", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "halo-atomic-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("replaces target contents fully", async () => {
    const p = join(dir, "f.json");
    await atomicWriteFile(p, "first");
    await atomicWriteFile(p, "second");
    expect(await readFile(p, "utf-8")).toBe("second");
  });

  it("leaves no .tmp files behind", async () => {
    const p = join(dir, "f.json");
    await atomicWriteFile(p, "data");
    const files = await readdir(dir);
    expect(files.some((f) => f.includes(".tmp-"))).toBe(false);
  });

  it("backupFile is a no-op when the source is missing", async () => {
    await expect(backupFile(join(dir, "missing.json"))).resolves.toBeUndefined();
    expect(await readdir(dir)).toEqual([]);
  });
});
