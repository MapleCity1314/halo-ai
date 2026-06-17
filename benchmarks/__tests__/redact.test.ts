import { describe, it, expect } from "vitest";
import { redact, redactString, safeJson } from "../src/redact.js";

describe("redaction", () => {
  it("masks DeepSeek/OpenAI sk- keys in strings", () => {
    expect(redactString("key sk-a88f96f7da2c4b69b76a87353ea702be end")).toBe("key [REDACTED] end");
  });

  it("masks Anthropic and Google key shapes", () => {
    expect(redactString("sk-ant-abc12345 and AIzaSyABCDEFGHIJ")).toBe("[REDACTED] and [REDACTED]");
  });

  it("drops secret-named keys entirely", () => {
    const out = redact({ authorization: "Bearer sk-xyz12345", apiKey: "sk-abc12345", keep: 1 });
    expect(out).toEqual({ keep: 1 });
  });

  it("recurses into nested objects and arrays", () => {
    const out = redact({
      list: [{ token: "sk-secret99", note: "ok" }],
      meta: { value: "embedded sk-deadbeef99 here" },
    });
    expect(out).toEqual({
      list: [{ note: "ok" }],
      meta: { value: "embedded [REDACTED] here" },
    });
  });

  it("safeJson never emits a recognizable key", () => {
    const json = safeJson({ headers: { Authorization: "Bearer sk-a88f96f7da2c4b69" } });
    expect(json).not.toContain("sk-a88f96f7da2c4b69");
    expect(json).not.toContain("Authorization");
  });
});
