import { readdir, readFile } from "node:fs/promises";
import type { SkillMetadata } from "./session.js";
import type { Sandbox } from "./sandbox.js";

/**
 * Discover Agent Skills from a set of directories.
 *
 * Scans each directory for subdirectories containing a `SKILL.md` file,
 * parses the YAML frontmatter (`name`, `description`), and returns
 * deduplicated metadata (first skill with a given name wins — allows
 * project-level overrides).
 *
 * When `sandbox` is provided, file operations use the sandbox abstraction
 * instead of raw Node `fs` (enables cross-platform/browser usage).
 * Without sandbox, falls back to `node:fs/promises` (**@nodeOnly**).
 *
 * @example
 * ```ts
 * const skills = await discoverSkills({
 *   directories: [".halo/skills"],
 *   sandbox: new VirtualSandbox(),
 * });
 * ```
 */
export async function discoverSkills(opts: {
  directories: string[];
  sandbox?: Sandbox;
}): Promise<SkillMetadata[]> {
  const sb = opts.sandbox;
  const skills: SkillMetadata[] = [];
  const seen = new Set<string>();

  for (const dir of opts.directories) {
    let entries: { name: string; isDirectory: boolean }[];
    try {
      if (sb) {
        entries = await sb.readdir(dir);
      } else {
        const raw = await readdir(dir, { withFileTypes: true });
        entries = raw.map((e) => ({ name: e.name, isDirectory: e.isDirectory() }));
      }
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory) continue;

      const skillDir = `${dir}/${entry.name}`.replace(/\/+/g, "/");
      const skillFile = `${skillDir}/SKILL.md`;

      try {
        const content = sb ? await sb.readFile(skillFile) : await readFile(skillFile, "utf-8");
        const frontmatter = parseFrontmatter(content);

        if (!frontmatter.name || !frontmatter.description) continue;
        if (seen.has(frontmatter.name)) continue;

        seen.add(frontmatter.name);
        const skill: SkillMetadata = {
          name: frontmatter.name,
          description: frontmatter.description,
          path: skillDir,
        };
        if (frontmatter.modalities) skill.modalities = frontmatter.modalities;
        if (frontmatter.requiresApproval !== undefined) {
          skill.requiresApproval = frontmatter.requiresApproval;
        }
        skills.push(skill);
      } catch {
        // SKILL.md missing or unreadable — skip.
        continue;
      }
    }
  }

  return skills;
}

/**
 * Extract name and description from YAML frontmatter.
 *
 * Supports inline values (`key: value`, optionally quoted) **and** YAML block
 * scalars — folded (`key: >`) and literal (`key: |`), with optional chomping
 * indicators (`>-`, `|+`). Many community skills from the `npx skills`
 * ecosystem write multi-line `description: >` blocks; a parser that only read
 * the first line would silently capture just `>`.
 */
function parseFrontmatter(content: string): {
  name?: string;
  description?: string;
  modalities?: ("vision" | "audio" | "file")[];
  requiresApproval?: boolean;
} {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match?.[1]) return {};

  const yaml = match[1];
  const name = extractYamlField(yaml, "name");
  const description = extractYamlField(yaml, "description");

  const modalitiesRaw = extractYamlField(yaml, "modalities");
  const modalities = modalitiesRaw
    ? modalitiesRaw
        .split(",")
        .map((m) => m.trim().toLowerCase())
        .filter((m): m is "vision" | "audio" | "file" => ["vision", "audio", "file"].includes(m))
    : undefined;

  const approvalRaw = extractYamlField(yaml, "requires_approval");
  const requiresApproval =
    approvalRaw === undefined ? undefined : approvalRaw.toLowerCase() === "true";

  return {
    name,
    description,
    modalities: modalities && modalities.length > 0 ? modalities : undefined,
    requiresApproval,
  };
}

/**
 * Read one top-level frontmatter field, handling inline values and `>`/`|`
 * block scalars. Folded blocks join lines with spaces (blank line → newline);
 * literal blocks join with newlines.
 */
function extractYamlField(yaml: string, key: string): string | undefined {
  const lines = yaml.split(/\r?\n/);
  const keyRe = new RegExp(`^${key}:(.*)$`);
  let idx = -1;
  let inlineAfter = "";
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(keyRe);
    if (m) {
      idx = i;
      inlineAfter = m[1]!.trim();
      break;
    }
  }
  if (idx === -1) return undefined;

  const isBlock = /^[>|][+-]?$/.test(inlineAfter);
  if (isBlock) {
    const literal = inlineAfter.startsWith("|");
    const block: string[] = [];
    for (let i = idx + 1; i < lines.length; i++) {
      const line = lines[i]!;
      if (line.trim() === "") {
        block.push("");
        continue;
      }
      // A line dedented to the key level ends the block.
      if (/^\S/.test(line)) break;
      block.push(line.trim());
    }
    while (block.length > 0 && block[block.length - 1] === "") block.pop();
    if (literal) return block.join("\n").trim() || undefined;
    // Folded: blank line → paragraph break; otherwise join with a space.
    let out = "";
    for (const piece of block) {
      if (piece === "") out += "\n";
      else out += (out && !out.endsWith("\n") ? " " : "") + piece;
    }
    return out.trim() || undefined;
  }

  // Inline: strip a matching pair of surrounding quotes.
  const unquoted = inlineAfter.replace(/^(["'])([\s\S]*)\1$/, "$2").trim();
  return unquoted || undefined;
}
