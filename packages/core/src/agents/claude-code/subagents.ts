// CLI definitions use a map keyed by name, unlike file-based agent frontmatter.
// https://code.claude.com/docs/en/sub-agents#supported-frontmatter-fields
export const claudeCliAgentFields = [
  "description", "prompt", "tools", "disallowedTools", "model", "permissionMode", "mcpServers",
  "hooks", "maxTurns", "autoCompactWindow", "skills", "initialPrompt", "memory", "effort",
  "background", "omitClaudeMd", "isolation"
] as const;

const choices: Record<string, string[]> = {
  effort: ["low", "medium", "high", "xhigh", "max"],
  isolation: ["worktree"],
  memory: ["user", "project", "local"],
  permissionMode: ["default", "manual", "acceptEdits", "auto", "dontAsk", "bypassPermissions", "plan"]
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Return the offending path so both the form and the launcher can report it without exposing prompts.
export function invalidClaudeAgentField(agents: unknown): string | undefined {
  if (!record(agents)) return "--agents";
  for (const [name, definition] of Object.entries(agents)) {
    if (!name.trim() || name.startsWith("-") || name.includes(":") || name.length > 256 ||
        ["__proto__", "prototype", "constructor"].includes(name) || !record(definition)) return name || "--agents";
    if (typeof definition.description !== "string" || !definition.description.trim()) return name + ".description";
    if (typeof definition.prompt !== "string") return name + ".prompt";
    for (const [field, value] of Object.entries(definition)) {
      const path = name + "." + field;
      if (!claudeCliAgentFields.some(key => key === field)) return path;
      switch (field) {
        case "background": case "omitClaudeMd":
          if (typeof value !== "boolean") return path;
          break;
        case "maxTurns": case "autoCompactWindow":
          if (typeof value !== "number" || !Number.isSafeInteger(value) || value < (field === "maxTurns" ? 1 : 100000)) return path;
          break;
        case "hooks":
          if (!record(value)) return path;
          break;
        case "mcpServers":
          if (!Array.isArray(value) || !value.every(item => typeof item === "string" || record(item))) return path;
          break;
        case "tools": case "disallowedTools": case "skills":
          if (field !== "skills" && typeof value === "string") break;
          if (!Array.isArray(value) || !value.every(item => typeof item === "string")) return path;
          break;
        default:
          if (typeof value !== "string" || (choices[field] && !choices[field].includes(value))) return path;
      }
    }
  }
  return undefined;
}
