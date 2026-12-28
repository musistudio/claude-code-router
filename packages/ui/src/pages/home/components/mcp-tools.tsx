import { browserToolsEnabled } from "@ccr/core/runtime/features";
import {
  AppConfig, AppCopy, Button, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle,
  Field, Globe, createMcpServerDraft, createMcpServerDraftFromConfig, createMcpServerDraftFromUnknown,
  GatewayMcpServerConfig, GatewayProviderConfig, Input, KeyRound, KeyValueRowsControl,
  mcpServerConfigFromDraft, mcpServerEndpointSummary, mcpServerTransportOptions, mcpStdioMessageModeOptions,
  McpServerDraft, normalizeProviderModelSelector, normalizeToolHubConfig, Pencil, Plus, SelectControl,
  translateOptions, Textarea, Trash2, useAppText, useEffect, useMemo, useState, validateMcpServerDraft, X
} from "../shared/index";
import { ModelSelector } from "./model-selector";
import { SettingsSwitchRow } from "./settings-switch-row";

export function McpToolsView({
  desktop,
  copy,
  mcpServers,
  onChange,
  onChangeMcpServers,
  providers,
  toolHub
}: {
  desktop?: boolean;
  copy: AppCopy;
  mcpServers: GatewayMcpServerConfig[];
  onChange: (patch: Partial<AppConfig["toolHub"]>) => void;
  onChangeMcpServers: (servers: GatewayMcpServerConfig[]) => void;
  providers: GatewayProviderConfig[];
  toolHub: AppConfig["toolHub"];
}) {
  const t = useAppText();
  const selectedProviderModel = useMemo(() => selectedToolHubProviderModelValue(toolHub, providers), [providers, toolHub]);
  const [mcpDialogDraft, setMcpDialogDraft] = useState<McpServerDraft>(() => createMcpServerDraft(mcpServers));
  const [mcpDialogError, setMcpDialogError] = useState("");
  const [mcpDialogIndex, setMcpDialogIndex] = useState<number | undefined>();
  const [mcpDialogOpen, setMcpDialogOpen] = useState(false);
  const [mcpJsonDialogOpen, setMcpJsonDialogOpen] = useState(false);
  const [mcpJsonError, setMcpJsonError] = useState("");
  const [mcpJsonText, setMcpJsonText] = useState("");
  const [maxToolsDraft, setMaxToolsDraft] = useState(String(toolHub.maxTools));
  const [timeoutDraft, setTimeoutDraft] = useState(String(toolHub.requestTimeoutMs));

  useEffect(() => {
    setMaxToolsDraft(String(toolHub.maxTools));
  }, [toolHub.maxTools]);

  useEffect(() => {
    setTimeoutDraft(String(toolHub.requestTimeoutMs));
  }, [toolHub.requestTimeoutMs]);

  const selectProviderModel = (value: string) => {
    if (!value) {
      onChange({
        llm: {
          ...toolHub.llm,
          model: ""
        }
      });
      return;
    }
    const parsed = parseProviderModelSelectValue(value);
    if (!parsed) {
      return;
    }
    const provider = providers.find((item) => item.name === parsed.provider);
    onChange({
      llm: {
        ...toolHub.llm,
        apiKey: providerApiKey(provider),
        baseUrl: providerBaseUrl(provider),
        model: parsed.model
      }
    });
  };

  const commitNumber = (key: "maxTools" | "requestTimeoutMs", raw: string) => {
    const parsed = Number(raw.trim());
    if (!raw.trim() || !Number.isFinite(parsed)) {
      if (key === "maxTools") {
        setMaxToolsDraft(String(toolHub.maxTools));
      } else {
        setTimeoutDraft(String(toolHub.requestTimeoutMs));
      }
      return;
    }
    const normalized = normalizeToolHubConfig({
      ...toolHub,
      [key]: parsed
    });
    if (key === "maxTools") {
      setMaxToolsDraft(String(normalized.maxTools));
    } else {
      setTimeoutDraft(String(normalized.requestTimeoutMs));
    }
    onChange(normalized);
  };

  const openAddMcpDialog = () => {
    setMcpDialogDraft({ ...createMcpServerDraft(mcpServers), mode: toolHub.enabled ? "deferred" : "direct" });
    setMcpDialogError("");
    setMcpDialogIndex(undefined);
    setMcpDialogOpen(true);
  };

  const openImportMcpJsonDialog = () => {
    setMcpJsonText("");
    setMcpJsonError("");
    setMcpJsonDialogOpen(true);
  };

  const openEditMcpDialog = (index: number) => {
    const server = mcpServers[index];
    if (!server) {
      return;
    }
    setMcpDialogDraft(createMcpServerDraftFromConfig(server));
    setMcpDialogError("");
    setMcpDialogIndex(index);
    setMcpDialogOpen(true);
  };

  const submitMcpDialog = () => {
    const validationError = validateMcpServerDraft(mcpDialogDraft);
    if (validationError) {
      setMcpDialogError(validationError);
      return;
    }
    const normalizedName = mcpDialogDraft.name.trim().toLowerCase();
    if (mcpServers.some((server, index) => index !== mcpDialogIndex && server.name.trim().toLowerCase() === normalizedName)) {
      setMcpDialogError("MCP server name already exists.");
      return;
    }
    const nextServers = [...mcpServers];
    const server = mcpServerConfigFromDraft(mcpDialogDraft, nextServers, mcpDialogIndex);
    if (mcpDialogIndex === undefined) {
      nextServers.push(server);
    } else {
      nextServers[mcpDialogIndex] = server;
    }
    onChangeMcpServers(nextServers);
    setMcpDialogOpen(false);
    setMcpDialogError("");
  };

  const removeMcpServer = (index: number) => {
    onChangeMcpServers(mcpServers.filter((_, itemIndex) => itemIndex !== index));
  };

  const importMcpJson = () => {
    const result = parseMcpServersJson(mcpJsonText, mcpServers);
    if ("error" in result) {
      setMcpJsonError(result.error);
      return;
    }
    onChangeMcpServers([...mcpServers, ...result.servers.map((server): GatewayMcpServerConfig => ({
      ...server, mode: server.mode ?? (toolHub.enabled ? "deferred" : "direct")
    }))]);
    setMcpJsonDialogOpen(false);
    setMcpJsonError("");
    setMcpJsonText("");
  };

  return (
    <div className="grid min-w-0 grid-cols-1 gap-5 pb-6">
      <div className="grid gap-1">
        <h3 className="text-[15px] font-semibold text-foreground">{copy.navigation.toolhub}</h3>
        <p className="text-[12px] leading-5 text-muted-foreground">{copy.settings.toolHubDescription}</p>
      </div>
      <div className="grid grid-cols-1 gap-3">
        {desktop && browserToolsEnabled && <SettingsSwitchRow
          checked={toolHub.browserAutomation}
          description={copy.settings.toolHubBrowserAutomationDescription}
          icon={Globe}
          label={copy.settings.toolHubBrowserAutomation}
          onChange={(browserAutomation) => onChange({ browserAutomation })}
        />}
        <SettingsSwitchRow
          checked={toolHub.enabled}
          description={copy.settings.toolHubEnabledDescription}
          icon={KeyRound}
          label={copy.settings.toolHubEnabled}
          onChange={(enabled) => onChange({ enabled })}
        />
      </div>
      {toolHub.enabled ? (
        <>
          <div className="grid grid-cols-1 gap-3 rounded-md border border-border/70 bg-card/70 p-3 md:grid-cols-2">
            <Field className="md:col-span-2" label={copy.settings.toolHubModel}>
              <ModelSelector
                onChange={selectProviderModel}
                placeholder={copy.settings.toolHubModelPlaceholder}
                providers={providers}
                value={selectedProviderModel}
              />
            </Field>
            <Field label={copy.settings.toolHubMaxTools}>
              <Input
                min={1}
                max={20}
                onBlur={() => commitNumber("maxTools", maxToolsDraft)}
                onChange={(event) => setMaxToolsDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    commitNumber("maxTools", maxToolsDraft);
                  }
                }}
                type="number"
                value={maxToolsDraft}
              />
            </Field>
            <Field label={copy.settings.toolHubTimeout}>
              <Input
                min={8000}
                max={300000}
                onBlur={() => commitNumber("requestTimeoutMs", timeoutDraft)}
                onChange={(event) => setTimeoutDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    commitNumber("requestTimeoutMs", timeoutDraft);
                  }
                }}
                step={1000}
                type="number"
                value={timeoutDraft}
              />
            </Field>
          </div>
        </>
      ) : null}
      <div className="grid grid-cols-1 gap-3 rounded-md border border-border/70 bg-card/70 p-3">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-semibold text-foreground">{t("Global MCP servers")}</div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">{t("All servers are available to Fusion. Direct servers stay connected to Agents when discovery is off.")}</div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button onClick={openImportMcpJsonDialog} size="sm" type="button" variant="outline">
              {t("Import JSON")}
            </Button>
            <Button onClick={openAddMcpDialog} size="sm" type="button" variant="outline">
              <Plus className="h-4 w-4" />
              {t("Add MCP server")}
            </Button>
          </div>
        </div>
        {mcpServers.length === 0 ? (
          <div className="rounded-md border border-dashed border-border/70 px-3 py-3 text-[12px] text-muted-foreground">
            {t("No MCP servers configured")}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2">
            {mcpServers.map((server, index) => (
              <div key={`${server.name}-${index}`} className="flex min-w-0 items-center gap-2 rounded-md border border-border/70 bg-background/60 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-semibold text-foreground" title={server.name}>{server.name}</div>
                  <div className="truncate text-[11px] text-muted-foreground" title={mcpServerEndpointSummary(server)}>
                    {server.transport} · {mcpServerEndpointSummary(server)}
                  </div>
                </div>
                <span className="shrink-0 rounded bg-muted px-2 py-1 text-[11px] text-muted-foreground">
                  {server.mode === "direct" ? t("Direct") : server.mode === "fusion" ? t("Fusion only")
                    : toolHub.enabled ? t("On demand") : server.mode === "deferred" ? t("Discovery paused") : t("Fusion only")}
                </span>
                <Button aria-label={t("Edit MCP server")} onClick={() => openEditMcpDialog(index)} size="iconSm" title={t("Edit MCP server")} type="button" variant="ghost">
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button aria-label={t("Remove MCP server")} onClick={() => removeMcpServer(index)} size="iconSm" title={t("Remove MCP server")} type="button" variant="ghost">
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
      <McpServerDialog
        draft={mcpDialogDraft}
        error={mcpDialogError}
        mode={mcpDialogIndex === undefined ? "add" : "edit"}
        onChange={(patch) => setMcpDialogDraft((current) => ({ ...current, ...patch }))}
        onClose={() => setMcpDialogOpen(false)}
        onSubmit={submitMcpDialog}
        open={mcpDialogOpen}
      />
      <McpJsonDialog
        error={mcpJsonError}
        onChange={setMcpJsonText}
        onClose={() => setMcpJsonDialogOpen(false)}
        onSubmit={importMcpJson}
        open={mcpJsonDialogOpen}
        value={mcpJsonText}
      />
    </div>
  );
}

function McpServerDialog({
  draft,
  error,
  mode,
  onChange,
  onClose,
  onSubmit,
  open
}: {
  draft: McpServerDraft;
  error: string;
  mode: "add" | "edit";
  onChange: (patch: Partial<McpServerDraft>) => void;
  onClose: () => void;
  onSubmit: () => void;
  open: boolean;
}) {
  const t = useAppText();
  const transportOptions = translateOptions(mcpServerTransportOptions, t);
  const stdioMessageModeOptions = translateOptions(mcpStdioMessageModeOptions, t);

  return (
    <Dialog onOpenChange={(nextOpen) => !nextOpen && onClose()} open={open}>
      <DialogContent className="max-w-[760px]">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{mode === "add" ? t("Add MCP server") : t("Edit MCP server")}</DialogTitle>
          </div>
          <Button aria-label={t("Close dialog")} onClick={onClose} size="iconSm" title={t("Close")} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>
        <DialogBody>
          <div className="grid grid-cols-1 gap-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("MCP server")}>
                <Input onChange={(event) => onChange({ name: event.target.value })} value={draft.name} />
              </Field>
              <Field label={t("Transport")}>
                <SelectControl
                  onChange={(transport) => onChange({ transport: transport as McpServerDraft["transport"] })}
                  options={transportOptions}
                  value={draft.transport}
                />
              </Field>
            </div>
            <Field label={t("Agent access")}>
              <SelectControl
                value={draft.mode ?? "legacy"}
                options={[
                  { label: t("Direct"), value: "direct" },
                  { label: t("On demand"), value: "deferred" },
                  { label: t("Fusion only"), value: "fusion" },
                  ...(!draft.mode ? [{ label: t("Follow discovery setting (legacy)"), value: "legacy" }] : [])
                ]}
                onChange={(value) => onChange({ mode: value === "legacy" ? undefined : value as McpServerDraft["mode"] })}
              />
            </Field>
            {draft.transport === "stdio" ? (
              <div className="grid grid-cols-1 gap-3">
                <Field label={t("Command")}>
                  <Input onChange={(event) => onChange({ command: event.target.value })} value={draft.command} />
                </Field>
                <Field label={t("Arguments")}>
                  <Input onChange={(event) => onChange({ argsText: event.target.value })} value={draft.argsText} />
                </Field>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label={t("Working directory")}>
                    <Input onChange={(event) => onChange({ cwd: event.target.value })} value={draft.cwd} />
                  </Field>
                  <Field label={t("Stdio message mode")}>
                    <SelectControl
                      onChange={(stdioMessageMode) => onChange({ stdioMessageMode: stdioMessageMode as McpServerDraft["stdioMessageMode"] })}
                      options={stdioMessageModeOptions}
                      value={draft.stdioMessageMode}
                    />
                  </Field>
                </div>
                <Field label={t("Environment variables")}>
                  <KeyValueRowsControl
                    addLabel={t("Add variable")}
                    onChange={(envRows) => onChange({ envRows })}
                    rows={draft.envRows}
                  />
                </Field>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                <Field label={t("URL")}>
                  <Input onChange={(event) => onChange({ url: event.target.value })} value={draft.url} />
                </Field>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label={t("API key")}>
                    <Input autoComplete="off" onChange={(event) => onChange({ apiKey: event.target.value })} type="password" value={draft.apiKey} />
                  </Field>
                  <Field label={t("API key env")}>
                    <Input onChange={(event) => onChange({ apiKeyEnv: event.target.value })} value={draft.apiKeyEnv} />
                  </Field>
                </div>
                <Field label={t("Headers")}>
                  <KeyValueRowsControl
                    addLabel={t("Add variable")}
                    onChange={(headerRows) => onChange({ headerRows })}
                    rows={draft.headerRows}
                  />
                </Field>
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("Request timeout")}>
                <Input onChange={(event) => onChange({ requestTimeoutMs: event.target.value })} type="number" value={draft.requestTimeoutMs} />
              </Field>
              <Field label={t("Startup timeout")}>
                <Input onChange={(event) => onChange({ startupTimeoutMs: event.target.value })} type="number" value={draft.startupTimeoutMs} />
              </Field>
            </div>
            {error ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">{t(error)}</div>
            ) : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose} type="button" variant="outline">
            {t("Cancel")}
          </Button>
          <Button onClick={onSubmit} type="button">
            <Plus className="h-4 w-4" />
            {mode === "add" ? t("Add") : t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function McpJsonDialog({
  error,
  onChange,
  onClose,
  onSubmit,
  open,
  value
}: {
  error: string;
  onChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
  open: boolean;
  value: string;
}) {
  const t = useAppText();

  return (
    <Dialog onOpenChange={(nextOpen) => !nextOpen && onClose()} open={open}>
      <DialogContent className="max-w-[760px]">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{t("Import MCP JSON")}</DialogTitle>
          </div>
          <Button aria-label={t("Close dialog")} onClick={onClose} size="iconSm" title={t("Close")} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>
        <DialogBody>
          <div className="grid grid-cols-1 gap-3">
            <Field label={t("MCP JSON")}>
              <Textarea
                className="min-h-[260px] font-mono text-[12px]"
                onChange={(event) => onChange(event.target.value)}
                placeholder={[
                  '{',
                  '  "mcpServers": {',
                  '    "filesystem": {',
                  '      "command": "npx",',
                  '      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]',
                  "    }",
                  "  }",
                  "}"
                ].join("\n")}
                value={value}
              />
            </Field>
            {error ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">{t(error)}</div>
            ) : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose} type="button" variant="outline">
            {t("Cancel")}
          </Button>
          <Button onClick={onSubmit} type="button">
            {t("Import")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ParsedMcpServerRecord = {
  nameHint?: string;
  value: Record<string, unknown>;
};

function parseMcpServersJson(raw: string, existingServers: GatewayMcpServerConfig[]): { error: string } | { servers: GatewayMcpServerConfig[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "Invalid JSON." };
  }

  const records = mcpServerRecordsFromJson(parsed);
  if (records.length === 0) {
    return { error: "No MCP servers found in JSON." };
  }

  const importedNames = new Set(existingServers.map((server) => server.name.trim().toLowerCase()));
  const servers: GatewayMcpServerConfig[] = [];
  for (const record of records) {
    const draft = createMcpServerDraftFromUnknown({
      ...record.value,
      name: typeof record.value.name === "string" && record.value.name.trim() ? record.value.name : record.nameHint ?? ""
    });
    const validationError = validateMcpServerDraft(draft);
    if (validationError) {
      return { error: validationError };
    }
    const normalizedName = draft.name.trim().toLowerCase();
    if (importedNames.has(normalizedName)) {
      return { error: "MCP server name already exists." };
    }
    importedNames.add(normalizedName);
    servers.push(mcpServerConfigFromDraft(draft, [...existingServers, ...servers], undefined));
  }

  return { servers };
}

function mcpServerRecordsFromJson(value: unknown): ParsedMcpServerRecord[] {
  if (Array.isArray(value)) {
    return value
      .filter(isPlainObject)
      .map((item) => ({ value: item }));
  }
  if (!isPlainObject(value)) {
    return [];
  }
  const mcpServers = value.mcpServers ?? value.mcp_servers;
  if (Array.isArray(mcpServers)) {
    return mcpServers
      .filter(isPlainObject)
      .map((item) => ({ value: item }));
  }
  if (isPlainObject(mcpServers)) {
    return Object.entries(mcpServers)
      .filter(([, item]) => isPlainObject(item))
      .map(([nameHint, item]) => ({ nameHint, value: item as Record<string, unknown> }));
  }
  return [{ value }];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function selectedToolHubProviderModelValue(toolHub: AppConfig["toolHub"], providers: GatewayProviderConfig[]): string {
  const model = toolHub.llm.model.trim();
  if (!model) {
    return "";
  }
  const baseUrl = toolHub.llm.baseUrl.trim();
  const matchedProvider = providers.find((provider) =>
    provider.models?.includes(model) &&
    (!baseUrl || !providerBaseUrl(provider) || providerBaseUrl(provider) === baseUrl)
  ) ?? providers.find((provider) => provider.models?.includes(model));
  return matchedProvider ? `${matchedProvider.name}/${model}` : normalizeProviderModelSelector(model);
}

function parseProviderModelSelectValue(value: string): { model: string; provider: string } | undefined {
  const normalized = normalizeProviderModelSelector(value);
  const slashIndex = normalized.indexOf("/");
  if (slashIndex <= 0 || slashIndex >= normalized.length - 1) {
    return undefined;
  }
  const provider = normalized.slice(0, slashIndex).trim();
  const model = normalized.slice(slashIndex + 1).trim();
  return provider && model ? { model, provider } : undefined;
}

function providerBaseUrl(provider: GatewayProviderConfig | undefined): string {
  return provider?.baseUrl || provider?.baseurl || provider?.api_base_url || "";
}

function providerApiKey(provider: GatewayProviderConfig | undefined): string {
  const direct = provider?.api_key || provider?.apiKey || provider?.apikey;
  if (direct) {
    return direct;
  }
  const credential = provider?.credentials?.find((item) => item.enabled !== false && (item.api_key || item.apiKey || item.apikey));
  return credential?.api_key || credential?.apiKey || credential?.apikey || "";
}
