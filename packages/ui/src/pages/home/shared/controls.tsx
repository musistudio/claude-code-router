import { disclosureMotion } from "@/motion/presets";
import { isCatalogAgent } from "@miwu/core/contracts/agent-catalog";
import { isEnabledGlobalProfile } from "@miwu/core/contracts/app";
import { GlobalScopeBadge, ProfileConnectionBadge, ProfileConnectionList } from "./profile-connections";
import { motionMs } from "@/motion/tokens";
import { useEffect, useId, useRef, useState } from "react";
import { MorphIcon } from "@musistudio/lucide-morph-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Check,
  ChevronDown,
  Copy,
  Monitor,
  Network,
  Plus,
  X
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip } from "@/components/ui/tooltip";
import { playPauseMorph } from "@/lib/morph-icon";
import { cn } from "@/lib/utils";
import type {
  AppConfig,
  GatewayStatus,
  ProfileConfig
} from "@miwu/core/contracts/app";
import {
  translateOptions,
  useAppText
} from "./i18n";
import { AnimatedIconSwap } from "./motion";

import { metricToneBar, normalizeProviderModelSelector } from "./common";
import { profileAgentLabel, profileAgentLogoUrl } from "./profiles";
import { routeTargetOptions } from "./providers";
import { createKeyValueDraftRow } from "./virtual-models";
import type { KeyValueDraftRow } from "./types";

export function Field({
  children,
  className,
  label,
  requirement,
  requirementLabel
}: {
  children: React.ReactNode;
  className?: string;
  label: string;
  requirement?: "optional" | "required";
  requirementLabel?: string;
}) {
  return (
    <Label className={cn("block min-w-0 space-y-1", className)}>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate text-[12px] font-medium text-muted-foreground">{label}</span>
        {requirement ? (
          <span className={cn(
            "shrink-0 rounded border px-1 py-0 text-[11px] font-semibold leading-4 tracking-wide",
            requirement === "required"
              ? "border-warning/25 bg-warning/10 text-warning"
              : "bg-muted/35 text-muted-foreground"
          )}>
            {requirementLabel ?? (requirement === "required" ? "Required" : "Optional")}
          </span>
        ) : null}
      </span>
      {children}
    </Label>
  );
}

export function FieldGroup({ children, className, label }: { children: React.ReactNode; className?: string; label: string }) {
  return (
    <div className={cn("block min-w-0 space-y-1", className)}>
      <span className="block truncate text-[12px] font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

export function AgentLogo({ agent, className }: { agent: ProfileConfig["agent"]; className?: string }) {
  const label = profileAgentLabel(agent);

  return (
    <span
      className={cn("flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-sm", isCatalogAgent(agent) && "dark:bg-white/95 dark:p-px", className)}
      title={label}
    >
      <img
        alt={`${label} icon`}
        className={cn("h-full w-full rounded-[inherit] object-contain", agent === "antigravity" && "scale-[1.2]")}
        src={profileAgentLogoUrl(agent)}
      />
    </span>
  );
}

export function agentSelectOption(agent: ProfileConfig["agent"], option?: { label: string; value: string }) {
  return {
    value: option?.value ?? agent,
    label: option?.label ?? profileAgentLabel(agent),
    icon: <AgentLogo agent={agent} className="size-4" />
  };
}

export function SelectControl({
  className,
  onChange,
  options,
  value
}: {
  className?: string;
  onChange: (value: string) => void;
  options: Array<{ disabled?: boolean; label: string; value: string }>;
  value: string;
}) {
  return <Select className={className} onValueChange={onChange} options={options} value={value} />;
}

export function RouteTargetControl({
  modelOptions,
  onChange,
  value
}: {
  modelOptions: Array<{ label: string; value: string }>;
  onChange: (value: string) => void;
  value: string;
}) {
  const t = useAppText();
  const normalizedValue = normalizeProviderModelSelector(value);

  if (modelOptions.length === 0) {
    return <Input onChange={(event) => onChange(event.target.value)} value={normalizedValue} />;
  }

  const options = routeTargetOptions(modelOptions, normalizedValue);
  return <SelectControl onChange={onChange} options={translateOptions(options, t)} value={normalizedValue} />;
}

export function TextAreaControl({
  className,
  minHeight,
  onChange,
  value
}: {
  className?: string;
  minHeight: number;
  onChange: (value: string) => void;
  value: string;
}) {
  const responsiveMinHeight = `min(${minHeight}px, max(132px, calc(100dvh - 220px)))`;

  return (
    <Textarea
      className={cn(
        "min-h-0",
        className
      )}
      onChange={(event) => onChange(event.target.value)}
      spellCheck={false}
      style={{ minHeight: responsiveMinHeight }}
      value={value}
    />
  );
}

export function KeyValueRowsControl({
  addLabel,
  maskSecrets,
  onBlur,
  onChange,
  rows
}: {
  addLabel: string;
  maskSecrets?: boolean;
  onBlur?: () => void;
  onChange: (rows: KeyValueDraftRow[]) => void;
  rows: KeyValueDraftRow[];
}) {
  const t = useAppText();
  const visibleRows = rows.length > 0 ? rows : [createKeyValueDraftRow()];

  function updateRow(index: number, patch: Partial<KeyValueDraftRow>) {
    const nextRows = [...visibleRows];
    nextRows[index] = { ...nextRows[index], ...patch };
    onChange(nextRows);
  }

  function addRow() {
    onChange([...visibleRows, createKeyValueDraftRow()]);
  }

  function removeRow(index: number) {
    onChange(visibleRows.filter((_, rowIndex) => rowIndex !== index));
  }

  return (
    <div className="space-y-2" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) onBlur?.();
    }}>
      {visibleRows.map((row, index) => (
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_28px_28px] gap-2" key={row.id}>
          <Input
            aria-label={t("Key")}
            onChange={(event) => updateRow(index, { key: event.target.value })}
            placeholder={t("Key")}
            value={row.key}
          />
          <Input
            aria-label={t("Value")}
            type={maskSecrets && /(?:TOKEN|PASSWORD|SECRET|API_KEY)$/i.test(row.key.trim()) ? "password" : "text"}
            onChange={(event) => updateRow(index, { value: event.target.value })}
            placeholder={t("Value")}
            value={row.value}
          />
          <Button
            aria-label={addLabel}
            onClick={addRow}
            size="iconSm"
            title={addLabel}
            type="button"
            variant="outline"
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Button
            aria-label={t("Remove")}
            disabled={visibleRows.length === 1 && !row.key.trim() && !row.value.trim()}
            onClick={() => removeRow(index)}
            size="iconSm"
            title={t("Remove")}
            type="button"
            variant="ghost"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      ))}
    </div>
  );
}

export function Toggle({
  ariaLabel,
  checked,
  disabled = false,
  onChange,
  title
}: {
  ariaLabel?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  title?: string;
}) {
  return <Switch aria-label={ariaLabel ?? title} checked={checked} disabled={disabled} onCheckedChange={onChange} title={title} />;
}

export type MetricTone = "amber" | "blue" | "indigo" | "rose" | "slate" | "teal";

export function MetricCard({ className, label, tone, value }: { className?: string; label: string; tone: MetricTone; value: string }) {
  return (
    <Card className={cn("flex h-full min-h-0 min-w-0 flex-col overflow-hidden", className)}>
      <div className={cn("h-1", metricToneBar(tone))} />
      <CardContent className="flex min-h-[88px] flex-1 flex-col justify-center">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-medium text-muted-foreground">{label}</div>
          <div className="mt-1 truncate text-[20px] font-semibold">{value}</div>
        </div>
      </CardContent>
    </Card>
  );
}

export function ServiceControlButton({
  busy,
  onClick,
  state,
  targetActive
}: {
  busy: boolean;
  onClick: () => void;
  state: GatewayStatus["state"];
  targetActive?: boolean;
}) {
  const t = useAppText();
  const statusId = useId();
  const reduced = useReducedMotion();
  const runtimeActive = state === "running" || state === "starting";
  const active = busy ? targetActive ?? !runtimeActive : runtimeActive;
  const status = busy ? (active ? "starting" : "pausing") : state;
  const pending = status === "starting" || status === "pausing";
  const label = t(status);
  const action = runtimeActive ? t("Pause service") : t("Start service");

  return (
    <Tooltip content={busy ? label : `${label} · ${action}`} contentClassName="first-letter:uppercase" side="bottom">
      <Button
        aria-label={busy ? label : action}
        aria-describedby={statusId}
        aria-busy={pending}
        data-state={status}
        className="app-service-control grid size-6 cursor-pointer place-items-center rounded-full outline-none transition-[background-color,color,scale] enabled:hover:bg-foreground/10 enabled:active:scale-90 focus-visible:ring-2 focus-visible:ring-ring/55 disabled:cursor-wait"
        disabled={busy}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={onClick}
        type="button"
        unstyled
      >
        <span aria-hidden="true" className="grid place-items-center">
          <MorphIcon
            active={active}
            asset={playPauseMorph}
            color="currentColor"
            duration={reduced ? 0 : motionMs.morph}
            size={14}
            strokeWidth={1}
          />
        </span>
        <span aria-live="polite" className="sr-only" id={statusId}>{label}</span>
      </Button>
    </Tooltip>
  );
}

export function EndpointTitleBar({
  children,
  config,
  endpoint,
  gatewayStatus
}: {
  children: React.ReactNode;
  config: AppConfig;
  endpoint: string;
  gatewayStatus: GatewayStatus;
}) {
  const t = useAppText();
  const [open, setOpen] = useState(false);
  const reduced = useReducedMotion();
  const [copiedKey, setCopiedKey] = useState("");
  const copyResetTimer = useRef<number>();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const running = gatewayStatus.state === "running";
  const value = endpoint.trim() || t("Not configured");
  const displayValue = value.replace(/^http:\/\/(?=(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$))/i, "");
  const loopbackEndpoint = loopbackEndpointFromStatus(value, config);
  const loopbackBaseUrl = gatewayBaseUrlFromEndpoint(loopbackEndpoint);
  const networkEndpoints = running ? gatewayStatus.networkEndpoints ?? [] : [];
  const globals = config.profile.enabled === false ? [] : config.profile.profiles.filter(isEnabledGlobalProfile);
  const globalHint = globals.length ? ` · ${t("Global scope")} ${globals.length}` : "";
  const connections = running ? gatewayStatus.profileConnections ?? [] : [];

  async function copyEndpoint(valueToCopy: string, key: string) {
    await copyEndpointTextToClipboard(valueToCopy);
    setCopiedKey(key);
    if (copyResetTimer.current) {
      window.clearTimeout(copyResetTimer.current);
    }
    copyResetTimer.current = window.setTimeout(() => setCopiedKey(""), 1300);
  }

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        if (rootRef.current?.contains(document.activeElement)) {
          triggerRef.current?.focus();
        }
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (copyResetTimer.current) {
        window.clearTimeout(copyResetTimer.current);
      }
    };
  }, []);

  return (
    <div
      className="app-no-drag gateway-capsule relative isolate flex h-[30px] w-fit min-w-0 max-w-[min(340px,100%)] items-center gap-0.5 px-1.5"
      ref={rootRef}
      data-expanded={open}
    >
      {children}
      <Button
        ref={triggerRef}
        aria-controls="endpoint-info-panel"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={(connections.length || globals.length ? `${value} · ${t("Agent connections")}` : value) + globalHint}
        className={cn(
          "flex h-6 min-w-0 cursor-pointer items-center gap-2 rounded-full pl-1 pr-1.5 text-left text-foreground/85 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/55",
          open && "text-foreground"
        )}
        onClick={() => setOpen((current) => !current)}
        title={value + globalHint}
        type="button"
        unstyled
      >
        {open && (
          <span className="gateway-expanded-title hidden" aria-hidden="true">
            <span className="truncate">{t("Gateway service")}</span>
            <span className="gateway-state">{t(gatewayStatus.state)}</span>
          </span>
        )}
        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] font-medium">{displayValue}</span>
        <ProfileConnectionBadge rows={connections} />
        {globals.length > 0 && <GlobalScopeBadge count={globals.length} />}
        <ChevronDown aria-hidden="true" className={cn("size-3 shrink-0 opacity-65 transition-transform duration-(--ui-duration-panel)", open && "rotate-180")} />
      </Button>

      <div className="gateway-glass" data-open={open}>
        <span aria-hidden="true" className="gateway-sheen" />
        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              {...disclosureMotion(reduced)}
              aria-label={t("Endpoint information")}
              className="overflow-hidden"
              id="endpoint-info-panel"
              role="dialog"
            >
              <div className="mx-2 mt-1 max-h-[min(320px,calc(100dvh-100px))] space-y-0.5 overflow-y-auto border-t pt-1 pb-2">
                <EndpointInfoRow
                  copied={copiedKey === `loopback:${loopbackBaseUrl}`}
                  label={t("Loopback")}
                  value={loopbackBaseUrl}
                  onCopy={(valueToCopy) => void copyEndpoint(valueToCopy, `loopback:${loopbackBaseUrl}`)}
                />
                {networkEndpoints.map((entry) => {
                  const baseUrl = gatewayBaseUrlFromEndpoint(entry.endpoint);
                  return (
                    <EndpointInfoRow
                      copied={copiedKey === `network:${entry.interfaceName}:${entry.address}`}
                      key={`${entry.interfaceName}-${entry.address}`}
                      label={t("Network")}
                      meta={entry.interfaceName}
                      value={baseUrl}
                      onCopy={(valueToCopy) => void copyEndpoint(valueToCopy, `network:${entry.interfaceName}:${entry.address}`)}
                    />
                  );
                })}
                <ProfileConnectionList rows={connections} globals={globals} />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

export function EndpointInfoRow({
  copied,
  label,
  meta,
  value,
  onCopy
}: {
  copied: boolean;
  label: string;
  meta?: string;
  value: string;
  onCopy: (value: string) => void;
}) {
  const t = useAppText();
  const Icon = meta === undefined ? Monitor : Network;
  const action = copied ? t("Copied") : t("Copy");

  return (
    <Button
      aria-label={`${action} · ${label} ${value}`}
      data-copied={copied}
      className="gateway-address flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-foreground/95 outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/55"
      title={`${action} · ${value}`}
      onClick={() => onCopy(value)}
      unstyled
    >
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[11px] leading-4 text-muted-foreground">{label}{meta && ` · ${meta}`}</span>
        <span className="block truncate font-mono text-[12px] leading-[18px]">{value}</span>
      </span>
      <AnimatedIconSwap className="gateway-copy shrink-0" iconKey={copied ? "copied" : "copy"}>
        {copied ? <Check className="size-4 text-success" /> : <Copy className="size-3.5 text-muted-foreground" />}
      </AnimatedIconSwap>
    </Button>
  );
}

function loopbackEndpointFromStatus(endpoint: string, config: AppConfig): string {
  try {
    const parsed = new URL(endpoint);
    return `http://127.0.0.1:${parsed.port || config.gateway.port}`;
  } catch {
    return `http://127.0.0.1:${config.gateway.port}`;
  }
}

function gatewayBaseUrlFromEndpoint(endpoint: string): string {
  try {
    const parsed = new URL(endpoint);
    parsed.pathname = appendGatewayBasePath(parsed.pathname);
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return `${endpoint.replace(/\/+$/, "")}/v1`;
  }
}

function appendGatewayBasePath(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, "");
  if (!normalized || normalized === "/") {
    return "/v1";
  }
  if (normalized.endsWith("/v1")) {
    return normalized;
  }
  return `${normalized}/v1`;
}

async function copyEndpointTextToClipboard(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Fall back to a temporary textarea for Electron/file contexts where clipboard permissions vary.
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "true");
  textarea.style.left = "-9999px";
  textarea.style.position = "fixed";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  textarea.remove();
}
