import { describe, it, expect } from "vitest";
import { analyzeSkill } from "../src/cache-advisor.js";
import { discoverSkills, type Sandbox } from "../src/index.js";

describe("analyzeSkill (WS-SKILLS)", () => {
  it("flags a timestamp in the skill description (cached prefix)", () => {
    const advice = analyzeSkill({ name: "reporter", description: "as of 2026-06-15T00:00 do X" });
    expect(advice.some((a) => a.pattern === "iso-timestamp")).toBe(true);
    expect(advice[0]!.location).toContain("skill:reporter:description");
  });

  it("passes a clean skill", () => {
    expect(analyzeSkill({ name: "summarizer", description: "Summarize a document." })).toEqual([]);
  });
});

describe("discoverSkills frontmatter (WS-SKILLS)", () => {
  function sandboxWith(skillMd: string): Sandbox {
    return {
      readdir: async () => [{ name: "my-skill", isDirectory: true }],
      readFile: async () => skillMd,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
  }

  it("parses modalities and requires_approval", async () => {
    const md = [
      "---",
      "name: image-analyzer",
      "description: Analyze an uploaded image",
      "modalities: vision, file",
      "requires_approval: true",
      "---",
      "body",
    ].join("\n");
    const skills = await discoverSkills({ directories: ["."], sandbox: sandboxWith(md) });
    expect(skills).toHaveLength(1);
    expect(skills[0]!.modalities).toEqual(["vision", "file"]);
    expect(skills[0]!.requiresApproval).toBe(true);
  });

  it("omits the optional fields when absent", async () => {
    const md = ["---", "name: plain", "description: A plain skill", "---", "body"].join("\n");
    const skills = await discoverSkills({ directories: ["."], sandbox: sandboxWith(md) });
    expect(skills[0]!.modalities).toBeUndefined();
    expect(skills[0]!.requiresApproval).toBeUndefined();
  });

  it("ignores unknown modality tokens", async () => {
    const md = ["---", "name: x", "description: d", "modalities: vision, telepathy", "---"].join(
      "\n",
    );
    const skills = await discoverSkills({ directories: ["."], sandbox: sandboxWith(md) });
    expect(skills[0]!.modalities).toEqual(["vision"]);
  });
});
