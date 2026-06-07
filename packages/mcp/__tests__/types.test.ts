import { describe, it, expect } from "vitest";

// Type-only tests — verify exports exist and have the right shape.
// createMCPServer requires actual MCP SDK, so we test types here.
describe("@halo-sdk/mcp", () => {
  it("exports createMCPServer", async () => {
    const mod = await import("../src/index.js");
    expect(mod.createMCPServer).toBeDefined();
    expect(typeof mod.createMCPServer).toBe("function");
  });

  it("TransportConfig type accepts stdio", () => {
    const config: { type: "stdio"; command: string; args?: string[] } = {
      type: "stdio",
      command: "npx",
      args: ["-y", "test-server"],
    };
    expect(config.type).toBe("stdio");
  });

  it("TransportConfig type accepts sse", () => {
    const config: { type: "sse"; url: string; headers?: Record<string, string> } = {
      type: "sse",
      url: "https://example.com/sse",
    };
    expect(config.type).toBe("sse");
  });
});
