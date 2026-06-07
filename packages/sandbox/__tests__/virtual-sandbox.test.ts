import { describe, it, expect } from "vitest";
import { VirtualSandbox } from "../src/virtual-sandbox.js";

describe("VirtualSandbox", () => {
  it("writes and reads a file", async () => {
    const sb = new VirtualSandbox();
    await sb.writeFile("test.txt", "hello");
    expect(await sb.readFile("test.txt")).toBe("hello");
  });

  it("writeFile creates parent directories automatically", async () => {
    const sb = new VirtualSandbox();
    await sb.writeFile("deep/nested/file.txt", "data");
    expect(await sb.readFile("deep/nested/file.txt")).toBe("data");
  });

  it("readFile throws ENOENT for missing files", async () => {
    const sb = new VirtualSandbox();
    await expect(sb.readFile("missing.txt")).rejects.toThrow("ENOENT");
  });

  it("exists returns true for existing files", async () => {
    const sb = new VirtualSandbox();
    await sb.writeFile("exists.txt", "");
    expect(await sb.exists("exists.txt")).toBe(true);
  });

  it("exists returns false for missing files", async () => {
    const sb = new VirtualSandbox();
    expect(await sb.exists("nope.txt")).toBe(false);
  });

  it("readdir lists files and directories", async () => {
    const sb = new VirtualSandbox();
    await sb.writeFile("a.txt", "");
    await sb.writeFile("sub/b.txt", "");

    const entries = await sb.readdir(".");
    const names = entries.map((e) => e.name).sort();

    expect(names).toContain("a.txt");
    expect(names).toContain("sub");
  });

  it("blocks path traversal via ../", async () => {
    const sb = new VirtualSandbox();
    await expect(sb.readFile("../../../etc/passwd")).rejects.toThrow("EACCES");
  });

  it("blocks absolute paths outside sandbox", async () => {
    const sb = new VirtualSandbox();
    await expect(sb.readFile("/etc/passwd")).rejects.toThrow("EACCES");
  });

  it("dispose clears all files", async () => {
    const sb = new VirtualSandbox();
    await sb.writeFile("data.txt", "test");
    await sb.dispose();
    expect(await sb.exists("data.txt")).toBe(false);
  });

  it("hasExec is false", () => {
    const sb = new VirtualSandbox();
    expect(sb.hasExec).toBe(false);
  });

  it("cwd is /sandbox", () => {
    const sb = new VirtualSandbox();
    expect(sb.cwd).toBe("/sandbox");
  });

  it("tools() returns readFile, writeFile, readdir", () => {
    const sb = new VirtualSandbox();
    const tools = sb.tools();
    expect(tools).toHaveProperty("readFile");
    expect(tools).toHaveProperty("writeFile");
    expect(tools).toHaveProperty("readdir");
    expect(tools).not.toHaveProperty("exec");
    expect(tools).not.toHaveProperty("execShell");
  });
});
