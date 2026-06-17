import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverSkills } from "../src/skills.js";

async function writeSkill(root: string, name: string, body: string): Promise<void> {
  const dir = join(root, name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), body, "utf-8");
}

describe("discoverSkills frontmatter (npx skills adaptation)", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "halo-skills-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("parses an inline quoted description", async () => {
    await writeSkill(root, "inline", `---\nname: inline\ndescription: "Do a thing."\n---\nbody`);
    const [s] = await discoverSkills({ directories: [root] });
    expect(s).toMatchObject({ name: "inline", description: "Do a thing." });
  });

  it("parses a folded (>) block-scalar description", async () => {
    const md = `---
name: folded
description: >
  Ultra-compressed mode. Cuts token usage ~75% while
  keeping full accuracy.
  Use when the user asks to be brief.
---
body`;
    await writeSkill(root, "folded", md);
    const [s] = await discoverSkills({ directories: [root] });
    expect(s!.description).toBe(
      "Ultra-compressed mode. Cuts token usage ~75% while keeping full accuracy. Use when the user asks to be brief.",
    );
  });

  it("parses a literal (|) block-scalar description preserving line breaks", async () => {
    const md = `---\nname: literal\ndescription: |\n  line one\n  line two\n---\nbody`;
    await writeSkill(root, "literal", md);
    const [s] = await discoverSkills({ directories: [root] });
    expect(s!.description).toBe("line one\nline two");
  });

  it("still reads modalities and requires_approval after a block description", async () => {
    const md = `---
name: rich
description: >
  A multi-line folded description that spans
  two lines.
modalities: vision, file
requires_approval: true
---
body`;
    await writeSkill(root, "rich", md);
    const [s] = await discoverSkills({ directories: [root] });
    expect(s).toMatchObject({
      name: "rich",
      modalities: ["vision", "file"],
      requiresApproval: true,
    });
    expect(s!.description).toBe("A multi-line folded description that spans two lines.");
  });
});
