import { catalogBinaryKey, catalogClient, type CatalogAgent } from "@ccr/core/contracts/agent-catalog";
import type { ProfileConfig } from "@ccr/core/contracts/app";
import {
  type AddProfileDraft, Field, Input, Select, Textarea, profileAgentLabel, useAppText
} from "../../shared/index";
import { updateEnvRows } from "../profiles";

type EnvironmentField = {
  key: string;
  label: string;
  values?: readonly string[];
  multiline?: boolean;
  surface?: "cli" | "app";
};

const binary = (key: string): EnvironmentField => ({ key, label: "CLI executable", surface: "cli" });
const flag = ["1", "0"];

// CCR_* entries configure the launcher. The other keys go to the corresponding client.
const environmentFields: Record<Exclude<ProfileConfig["agent"], CatalogAgent>, EnvironmentField[]> = {
  "claude-code": [
    binary("CCR_CLAUDE_CODE_BIN"),
    { key: "CCR_CLAUDE_CODE_AUTH_MODE", label: "Gateway authentication", values: ["auto", "api-key-helper", "wif"], surface: "cli" }
  ],
  codex: [
    { key: "CCR_CODEX_REMOTE_CLI_AUTH_FILE", label: "Remote CLI auth file", surface: "app" },
    { key: "CCR_CODEX_REMOTE_CLI_TIMEOUT_MS", label: "Remote CLI timeout (ms)", surface: "app" }
  ],
  antigravity: [
    binary("CCR_AGY_BIN"),
    { key: "AGY_LLM_GATEWAY_TIER_PRO", label: "Pro" },
    { key: "AGY_LLM_GATEWAY_TIER_FLASH", label: "Flash" },
    { key: "AGY_LLM_GATEWAY_TIER_FLASH_LITE", label: "Flash Lite" }
  ],
  grok: [
    binary("CCR_GROK_BIN"),
    { key: "GROK_HOME", label: "Source configuration directory" },
    { key: "GROK_AGENT", label: "Agent name or path" },
    { key: "GROK_SANDBOX", label: "Sandbox profile" },
    { key: "GROK_MEMORY", label: "Cross-session memory", values: flag },
    { key: "GROK_SUBAGENTS", label: "Subagents", values: flag },
    { key: "GROK_RESPECT_GITIGNORE", label: "Respect .gitignore", values: flag }
  ],
  kimi: [
    binary("CCR_KIMI_BIN"),
    { key: "CCR_KIMI_SOURCE_HOME", label: "Source configuration directory" },
    { key: "KIMI_DISABLE_TELEMETRY", label: "Disable telemetry", values: ["1"] },
    { key: "KIMI_CODE_CUSTOM_HEADERS", label: "Custom headers (one per line)", multiline: true }
  ],
  pi: [
    binary("CCR_PI_BIN"),
    { key: "PI_OFFLINE", label: "Skip startup network requests", values: ["1"] },
    { key: "PI_CACHE_RETENTION", label: "Prompt cache retention", values: ["long"] },
    { key: "PI_HYPERLINKS", label: "Terminal hyperlinks", values: ["auto", "1", "0"] },
    { key: "PI_IMAGE_PROTOCOL", label: "Terminal image protocol", values: ["auto", "kitty", "iterm2", "none"] }
  ],
  opencode: [
    binary("CCR_OPENCODE_BIN"),
    { key: "OPENCODE_DB", label: "OpenCode database path" }
  ],
  kilo: [
    binary("CCR_KILO_BIN"),
    { key: "KILO_TELEMETRY_LEVEL", label: "Telemetry level", values: ["off"] },
    { key: "KILO_DISABLE_MOUSE", label: "Disable terminal mouse", values: ["1"] }
  ],
  workbuddy: [],
  zcode: [],
  "claude-design": []
};

export function agentEnvironmentFields(draft: Pick<AddProfileDraft, "agent" | "surface">) {
  if (catalogClient(draft.agent)?.command) return [binary(catalogBinaryKey(draft.agent))];
  if (!(draft.agent in environmentFields)) return [];
  return environmentFields[draft.agent as keyof typeof environmentFields].filter(field =>
    !field.surface || draft.surface === "auto" || draft.surface === field.surface);
}

export function AgentSpecificSettings({ draft, modelValues, onChange, onCommit }: {
  modelValues: string[];
  draft: AddProfileDraft;
  onChange: (patch: Partial<AddProfileDraft>, immediate: boolean) => void;
  onCommit: () => void;
}) {
  const t = useAppText();
  const fields = agentEnvironmentFields(draft);
  const { agent, scope } = draft;
  const provider = ["codex", "kilo", "opencode", "workbuddy", "zcode"].includes(agent);
  const codexClient = ["codex", "workbuddy", "zcode"].includes(agent);
  const hasHome = (agent === "codex" || agent === "workbuddy") && scope === "global";
  const showConfig = (provider && scope === "global" && !(hasHome && draft.codexHome?.trim())) || agent === "zcode";
  const showSettings = agent === "claude-code" && scope === "global";
  if (!fields.length && !provider && !showSettings) return null;

  function textField(key: "settingsFile" | "configFile" | "providerId" | "providerName" | "codexCliPath" | "codexHome", label: string) {
    return (
      <Field label={t(label)}>
        <Input aria-label={t(label)} className="h-8 font-mono text-[11.5px]" value={draft[key] ?? ""}
          placeholder={t("Use default")} onBlur={onCommit}
          onChange={event => onChange({ [key]: event.target.value }, false)} />
      </Field>
    );
  }

  return (
    <section className="space-y-2.5 rounded-lg border bg-muted/15 p-3">
      <div className="text-[12px] font-semibold">{profileAgentLabel(agent)} · {t("Settings")}</div>
      {showSettings && textField("settingsFile", "Claude settings file")}
      {hasHome && textField("codexHome", "Configuration directory")}
      {showConfig && textField("configFile", "Configuration file")}
      {provider && <div className="grid grid-cols-2 gap-2">
        {textField("providerId", "Provider ID")}
        {textField("providerName", "Provider name")}
      </div>}
      {codexClient && textField("codexCliPath", "CLI executable")}
      {fields.map(({ key, label, values: choices, multiline }) => {
        const values = key.startsWith("AGY_LLM_GATEWAY_TIER_")
          ? draft.availableModels.length ? [draft.model, ...draft.availableModels] : modelValues
          : choices;
        const current = draft.envRows.find(row => row.key.trim() === key)?.value ?? "";
        const patch = (value: string) => onChange({ envRows: updateEnvRows(draft.envRows, key, value) }, Boolean(values));
        const props = { "aria-label": key, value: current, className: "font-mono text-[11.5px]" };
        return (
          <div className="space-y-1" key={key}>
            <label className="block text-[12px] font-medium" htmlFor={key}>{t(label)}</label>
            <code className="block break-all text-[10px] text-muted-foreground">{key}</code>
            {values ? (
              <Select {...props} id={key} onValueChange={patch} options={[
                { label: t("Use default"), value: "" },
                ...Array.from(new Set([...values, current].filter(Boolean)), value => ({ label: value, value }))
              ]} />
            ) : multiline ? (
              <Textarea {...props} id={key} onBlur={onCommit} onChange={event => patch(event.target.value)} />
            ) : (
              <Input {...props} id={key} onBlur={onCommit} onChange={event => patch(event.target.value)} />
            )}
          </div>
        );
      })}
    </section>
  );
}
