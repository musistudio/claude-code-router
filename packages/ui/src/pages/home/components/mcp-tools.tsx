import { browserToolsEnabled } from "@miwu/core/runtime/features";
import { createGrokMediaModelOptions } from "@miwu/core/media/models";
import type { ToolHubServerTools } from "@miwu/core/contracts/app";
import { Image as ImageIcon, Monitor } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import {
  AnimatedDisclosure, AnimatePresence, AppConfig, AppCopy, Badge, Button, ChevronDown, cn,
  Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, Field, Globe,
  createMcpServerDraft, createMcpServerDraftFromConfig, createMcpServerDraftFromUnknown,
  fusionWebSearchEnvKeysByProvider, fusionWebSearchProviderOptions,
  GatewayMcpServerConfig, GatewayProviderConfig, Input, KeyValueRowsControl,
  mcpServerConfigFromDraft, mcpServerEndpointSummary, mcpServerTransportOptions, mcpStdioMessageModeOptions,
  McpServerDraft, Pencil, Plus, Select, SelectControl, Server, Switch, Tabs, TabsList, TabsTrigger, Terminal,
  translateOptions, Textarea, Trash2, useAppText, useEffect, useMemo, useState, validateMcpServerDraft, X
} from "../shared/index";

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
  const [mcpDialogDraft, setMcpDialogDraft] = useState<McpServerDraft>(() => createMcpServerDraft(mcpServers));
  const [mcpDialogError, setMcpDialogError] = useState("");
  const [mcpDialogIndex, setMcpDialogIndex] = useState<number | undefined>();
  const [mcpDialogOpen, setMcpDialogOpen] = useState(false);
  const [mcpDialogTab, setMcpDialogTab] = useState<"form" | "json">("form");
  const [mcpJsonError, setMcpJsonError] = useState("");
  const [mcpJsonText, setMcpJsonText] = useState("");

  const serverTools: ToolHubServerTools = toolHub.serverTools ?? {
    mode: "off",
    webSearch: { provider: desktop ? "browser" : "brave" }
  };
  const webSearchEnabled = serverTools.mode !== "off";
  const webSearchProvider = serverTools.webSearch.provider;
  const webSearchEnv = serverTools.webSearch.env ?? {};
  const webSearchProviders = useMemo(
    () => fusionWebSearchProviderOptions.filter((option) => desktop || option.value !== "browser" || webSearchProvider === "browser"),
    [desktop, webSearchProvider]
  );
  const webSearchKeys = useMemo(
    () => fusionWebSearchEnvKeysByProvider[webSearchProvider].filter((key) => !key.endsWith("_ENDPOINT")),
    [webSearchProvider]
  );
  const imageModels = useMemo(() => createGrokMediaModelOptions(providers, "image"), [providers]);
  const allowedRemoteMcpServers = serverTools.remoteMcpServers ?? [];
  const hasDeferredServer = useMemo(() => mcpServers.some((server) => server.mode === "deferred"), [mcpServers]);

  useEffect(() => {
    if (hasDeferredServer && !toolHub.enabled) {
      onChange({ enabled: true });
    }
  }, [hasDeferredServer, onChange, toolHub.enabled]);

  const patchServerTools = (changes: Partial<ToolHubServerTools>) => {
    onChange({ serverTools: { ...serverTools, ...changes } });
  };

  const toggleWebSearch = (enabled: boolean) => {
    if (!enabled) {
      patchServerTools({ mode: "off" });
      return;
    }
    patchServerTools({
      mode: serverTools.mode === "gateway" ? "gateway" : "auto",
      codexLive: serverTools.codexLive ?? true
    });
  };

  const toggleRemoteMcpAccess = (serverName: string, enabled: boolean) => {
    const nextAllowed = enabled
      ? [...new Set([...allowedRemoteMcpServers, serverName])]
      : allowedRemoteMcpServers.filter((name) => name !== serverName);
    patchServerTools({ remoteMcpServers: nextAllowed });
  };

  const openAddMcpDialog = () => {
    setMcpDialogDraft({ ...createMcpServerDraft(mcpServers), mode: "deferred" });
    setMcpDialogError("");
    setMcpJsonError("");
    setMcpJsonText("");
    setMcpDialogTab("form");
    setMcpDialogIndex(undefined);
    setMcpDialogOpen(true);
  };

  const openEditMcpDialog = (index: number) => {
    const server = mcpServers[index];
    if (!server) {
      return;
    }
    setMcpDialogDraft(createMcpServerDraftFromConfig(server));
    setMcpDialogError("");
    setMcpDialogTab("form");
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
      ...server,
      mode: server.mode ?? "deferred"
    }))]);
    setMcpDialogOpen(false);
    setMcpJsonError("");
    setMcpJsonText("");
  };

  const imageModelOptions = useMemo(() => ([
    { value: "off", label: t("Disabled") },
    ...imageModels,
    ...(serverTools.imageModel && !imageModels.some((option) => option.value === serverTools.imageModel)
      ? [{ value: serverTools.imageModel, label: `${serverTools.imageModel} · ${t("Unavailable")}` }]
      : [])
  ]), [imageModels, serverTools.imageModel, t]);

  return (
    <div className="grid min-w-0 grid-cols-1 gap-5 pb-6">
      <section data-toolhub-section="" className="overflow-hidden rounded-xl border border-border/70 bg-card/70">
        <div className="flex min-w-0 items-center justify-between gap-3 px-4 py-3.5">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-foreground">{t("Built-in tools")}</h3>
            <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
              {t("Shared web search, image and browser capabilities for managed Agents. Reopen Agents after saving.")}
            </p>
          </div>
        </div>

        <div className="divide-y divide-border/50 border-t border-border/60">
          {/* Web search */}
          <div className="px-4 py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <ToolIconBadge active={webSearchEnabled} icon={Globe} />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-foreground">{t("Web search")}</div>
                <div className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                  {t("Provide web search for Agents and third-party models.")}
                </div>
              </div>
              <Switch
                aria-label={t("Web search")}
                checked={webSearchEnabled}
                onCheckedChange={toggleWebSearch}
              />
            </div>

            <AnimatePresence initial={false}>
              {webSearchEnabled ? (
                <AnimatedDisclosure key="web-search-options">
                  <div className="mt-3 grid grid-cols-1 gap-3 border-t border-border/50 pt-3 pl-11">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field label={t("Search provider")}>
                        <SelectControl
                          options={translateOptions(webSearchProviders, t)}
                          value={webSearchProvider}
                          onChange={(next) => {
                            const option = webSearchProviders.find((item) => item.value === next);
                            if (option) {
                              patchServerTools({
                                webSearch: { ...serverTools.webSearch, provider: option.value },
                                pageReader: "builtin"
                              });
                            }
                          }}
                        />
                      </Field>
                      {webSearchProvider !== "browser" && webSearchKeys.map((key) => (
                        <Field key={key} label={key}>
                          <Input
                            aria-label={key}
                            autoComplete="off"
                            placeholder={t("Defaults to the gateway environment")}
                            type={key.endsWith("API_KEY") ? "password" : "text"}
                            value={webSearchEnv[key] ?? ""}
                            onChange={(event) => patchServerTools({
                              webSearch: {
                                ...serverTools.webSearch,
                                env: { ...webSearchEnv, [key]: event.target.value }
                              }
                            })}
                          />
                        </Field>
                      ))}
                    </div>

                    {webSearchProvider === "browser" && !desktop ? (
                      <p className="text-[11px] text-warning">{t("In-app browser search requires the desktop gateway.")}</p>
                    ) : null}

                    <div className="flex min-w-0 items-center justify-between gap-3 pt-0.5">
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-foreground">{t("Read web pages")}</div>
                        <div className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                          {t("Allow reading public pages from user or search result URLs.")}
                        </div>
                      </div>
                      <Switch
                        aria-label={t("Read web pages")}
                        checked={Boolean(serverTools.webFetch)}
                        onCheckedChange={(webFetch) => patchServerTools({
                          webFetch,
                          ...(webFetch && !serverTools.pageReader ? { pageReader: "builtin" } : {})
                        })}
                      />
                    </div>
                  </div>
                </AnimatedDisclosure>
              ) : null}
            </AnimatePresence>
          </div>

          {/* Image generation */}
          <div className="flex min-w-0 flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <ToolIconBadge active={Boolean(serverTools.imageModel)} icon={ImageIcon} />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-foreground">{t("Image generation and editing")}</div>
                <div className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                  {imageModels.length > 0
                    ? t("Select an Images API model for image generation and editing.")
                    : t("Add an Images API model under Providers to enable image tools.")}
                </div>
              </div>
            </div>
            <div className="w-full shrink-0 sm:w-[220px]">
              <Select
                aria-label={t("Image generation and editing")}
                options={imageModelOptions}
                value={serverTools.imageModel || "off"}
                onValueChange={(value) => patchServerTools({ imageModel: value === "off" ? undefined : value })}
              />
            </div>
          </div>

          {/* Built-in browser automation */}
          {desktop && browserToolsEnabled ? (
            <div className="flex min-w-0 items-center gap-3 px-4 py-3.5">
              <ToolIconBadge active={toolHub.browserAutomation} icon={Monitor} />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-foreground">{copy.settings.toolHubBrowserAutomation}</div>
                <div className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                  {copy.settings.toolHubBrowserAutomationDescription}
                </div>
              </div>
              <Switch
                aria-label={copy.settings.toolHubBrowserAutomation}
                checked={toolHub.browserAutomation}
                onCheckedChange={(browserAutomation) => onChange({ browserAutomation })}
              />
            </div>
          ) : null}
        </div>
      </section>

      <section data-toolhub-section="" className="overflow-hidden rounded-xl border border-border/70 bg-card/70">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-foreground">{t("MCP servers")}</h3>
            <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
              {t("Available to managed Agents. Loaded on demand by default to save context.")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button onClick={openAddMcpDialog} size="sm" type="button">
              <Plus className="h-3.5 w-3.5" />
              {t("Add MCP server")}
            </Button>
          </div>
        </div>

        <div className="border-t border-border/60">
          {mcpServers.length === 0 ? (
            <div className="p-4">
              <div className="rounded-lg border border-dashed border-border/70 bg-muted/20 px-3 py-8 text-center">
                <Server className="mx-auto mb-2 h-6 w-6 text-muted-foreground/45" />
                <div className="text-[12px] text-muted-foreground">{t("No MCP servers configured")}</div>
                <div className="mt-1 text-[11px] text-muted-foreground/70">
                  {t("Click Add MCP server to connect one.")}
                </div>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-border/50">
              {mcpServers.map((server, index) => {
                const isRemote = server.transport !== "stdio";
                const remoteAllowed = isRemote && allowedRemoteMcpServers.includes(server.name);
                const modeInfo = mcpServerModeDisplay(server, toolHub.enabled, t);
                return (
                  <div
                    key={`${server.name}-${index}`}
                    className="group/row flex min-w-0 items-center gap-3 px-4 py-3 transition-colors duration-(--ui-duration-feedback) hover:bg-secondary/55"
                  >
                    <ToolIconBadge active={modeInfo.active} icon={isRemote ? Globe : Terminal} />
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-foreground" title={server.name}>
                          {server.name}
                        </span>
                        {modeInfo.badge ? (
                          <Badge className="shrink-0" variant={modeInfo.badge.variant}>
                            {modeInfo.badge.label}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" title={mcpServerEndpointSummary(server)}>
                        {server.transport} · {mcpServerEndpointSummary(server)}
                      </div>
                    </div>

                    {isRemote ? (
                      <Tooltip content={t("Allow the gateway to call this trusted remote MCP server using its configured credentials.")}>
                        <label className="flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground">
                          <span className="max-[640px]:hidden">{t("Server tool")}</span>
                          <Switch
                            aria-label={`${server.name} ${t("Server tool")}`}
                            checked={remoteAllowed}
                            onCheckedChange={(enabled) => toggleRemoteMcpAccess(server.name, enabled)}
                          />
                        </label>
                      </Tooltip>
                    ) : null}

                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        aria-label={t("Edit MCP server")}
                        onClick={() => openEditMcpDialog(index)}
                        size="iconSm"
                        title={t("Edit MCP server")}
                        type="button"
                        variant="ghost"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        aria-label={t("Remove MCP server")}
                        onClick={() => removeMcpServer(index)}
                        size="iconSm"
                        title={t("Remove MCP server")}
                        type="button"
                        variant="ghost"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <McpServerDialog
        draft={mcpDialogDraft}
        error={mcpDialogError}
        jsonError={mcpJsonError}
        jsonValue={mcpJsonText}
        mode={mcpDialogIndex === undefined ? "add" : "edit"}
        onChange={(patch) => setMcpDialogDraft((current) => ({ ...current, ...patch }))}
        onChangeJson={setMcpJsonText}
        onChangeTab={setMcpDialogTab}
        onClose={() => setMcpDialogOpen(false)}
        onImportJson={importMcpJson}
        onSubmit={submitMcpDialog}
        open={mcpDialogOpen}
        tab={mcpDialogTab}
      />
    </div>
  );
}

function ToolIconBadge({ active, icon: Icon }: { active: boolean; icon: typeof Globe }) {
  return (
    <span
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors",
        active ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
      )}
    >
      <Icon className="h-4 w-4" />
    </span>
  );
}

function mcpServerModeDisplay(
  server: GatewayMcpServerConfig,
  discoveryEnabled: boolean,
  t: (value: string) => string
): { active: boolean; badge?: { label: string; variant: "outline" | "secondary" } } {
  if (server.mode === "direct") {
    return { active: true, badge: { label: t("Direct"), variant: "secondary" } };
  }
  if (server.mode === "fusion" || (!server.mode && !discoveryEnabled)) {
    return { active: false, badge: { label: t("Disabled"), variant: "outline" } };
  }
  return { active: true };
}

function McpServerDialog({
  draft,
  error,
  jsonError,
  jsonValue,
  mode,
  onChange,
  onChangeJson,
  onChangeTab,
  onClose,
  onImportJson,
  onSubmit,
  open,
  tab
}: {
  draft: McpServerDraft;
  error: string;
  jsonError: string;
  jsonValue: string;
  mode: "add" | "edit";
  onChange: (patch: Partial<McpServerDraft>) => void;
  onChangeJson: (value: string) => void;
  onChangeTab: (tab: "form" | "json") => void;
  onClose: () => void;
  onImportJson: () => void;
  onSubmit: () => void;
  open: boolean;
  tab: "form" | "json";
}) {
  const t = useAppText();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const transportOptions = translateOptions(mcpServerTransportOptions, t);
  const stdioMessageModeOptions = translateOptions(mcpStdioMessageModeOptions, t);
  const activeTab = mode === "add" ? tab : "form";

  useEffect(() => {
    if (open) {
      setAdvancedOpen(false);
    }
  }, [open]);

  return (
    <Dialog onOpenChange={(nextOpen) => !nextOpen && onClose()} open={open}>
      <DialogContent className="max-w-[680px]">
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
            {mode === "add" ? (
              <Tabs value={activeTab} onValueChange={(value) => onChangeTab(value === "json" ? "json" : "form")}>
                <TabsList aria-label={t("Add MCP server")}>
                  <TabsTrigger value="form">{t("Form")}</TabsTrigger>
                  <TabsTrigger value="json">{t("Import JSON")}</TabsTrigger>
                </TabsList>
              </Tabs>
            ) : null}

            {activeTab === "json" ? (
              <>
                <Field label={t("MCP JSON")}>
                  <Textarea
                    className="min-h-[260px] font-mono text-[12px]"
                    onChange={(event) => onChangeJson(event.target.value)}
                    placeholder={[
                      "{",
                      '  "mcpServers": {',
                      '    "filesystem": {',
                      '      "command": "npx",',
                      '      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]',
                      "    }",
                      "  }",
                      "}"
                    ].join("\n")}
                    value={jsonValue}
                  />
                </Field>
                {jsonError ? (
                  <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">{t(jsonError)}</div>
                ) : null}
              </>
            ) : (
              <>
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
                {draft.transport === "stdio" ? (
                  <div className="grid grid-cols-1 gap-3">
                    <Field label={t("Command")}>
                      <Input onChange={(event) => onChange({ command: event.target.value })} value={draft.command} />
                    </Field>
                    <Field label={t("Arguments")}>
                      <Input onChange={(event) => onChange({ argsText: event.target.value })} value={draft.argsText} />
                    </Field>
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
                    <Field label={t("API key")}>
                      <Input autoComplete="off" onChange={(event) => onChange({ apiKey: event.target.value })} type="password" value={draft.apiKey} />
                    </Field>
                    <Field label={t("Headers")}>
                      <KeyValueRowsControl
                        addLabel={t("Add variable")}
                        onChange={(headerRows) => onChange({ headerRows })}
                        rows={draft.headerRows}
                      />
                    </Field>
                  </div>
                )}

                <div className="overflow-hidden rounded-md border bg-background">
                  <Button
                    aria-expanded={advancedOpen}
                    className="flex h-10 w-full items-center justify-between gap-3 px-3 text-left text-[12px] font-medium transition-colors hover:bg-muted/40"
                    onClick={() => setAdvancedOpen((value) => !value)}
                    type="button"
                    unstyled
                  >
                    <span className="min-w-0 truncate">{t("Advanced settings")}</span>
                    <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", advancedOpen && "rotate-180")} />
                  </Button>
                  <AnimatePresence initial={false}>
                    {advancedOpen ? (
                      <AnimatedDisclosure key="mcp-server-advanced">
                        <div className="grid grid-cols-1 gap-3 border-t p-3 sm:grid-cols-2">
                          <Field className="sm:col-span-2" label={t("Agent access")}>
                            <SelectControl
                              value={draft.mode ?? "legacy"}
                              options={[
                                { label: t("On demand (default)"), value: "deferred" },
                                { label: t("Direct"), value: "direct" },
                                { label: t("Disabled"), value: "fusion" },
                                ...(!draft.mode ? [{ label: t("Follow discovery setting (legacy)"), value: "legacy" }] : [])
                              ]}
                              onChange={(value) => onChange({ mode: value === "legacy" ? undefined : value as McpServerDraft["mode"] })}
                            />
                          </Field>
                          {draft.transport === "stdio" ? (
                            <>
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
                            </>
                          ) : (
                            <Field className="sm:col-span-2" label={t("API key env")}>
                              <Input onChange={(event) => onChange({ apiKeyEnv: event.target.value })} value={draft.apiKeyEnv} />
                            </Field>
                          )}
                          <Field label={t("Request timeout")}>
                            <Input onChange={(event) => onChange({ requestTimeoutMs: event.target.value })} type="number" value={draft.requestTimeoutMs} />
                          </Field>
                          <Field label={t("Startup timeout")}>
                            <Input onChange={(event) => onChange({ startupTimeoutMs: event.target.value })} type="number" value={draft.startupTimeoutMs} />
                          </Field>
                        </div>
                      </AnimatedDisclosure>
                    ) : null}
                  </AnimatePresence>
                </div>

                {error ? (
                  <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">{t(error)}</div>
                ) : null}
              </>
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose} type="button" variant="outline">
            {t("Cancel")}
          </Button>
          {activeTab === "json" ? (
            <Button onClick={onImportJson} type="button">
              {t("Import")}
            </Button>
          ) : (
            <Button onClick={onSubmit} type="button">
              <Plus className="h-4 w-4" />
              {mode === "add" ? t("Add") : t("Save")}
            </Button>
          )}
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
