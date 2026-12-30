import { fadeMotion, iconMotion, tabContentMotion } from "@/motion/presets";
import { useSlidingIndicator } from "@/components/ui/sliding-indicator";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { jsonArrayEntryCount, jsonContainerPreviewLimit } from "../shared/log-json-preview";
import {
  AnimatedIconSwap, Button, Check, ChevronRight, CircleAlert, cn, Copy,
  copyTextToClipboard, formatCompactNumber, isJsonContainer, jsonChildPath,
  RefreshCw, Search, useAppText, X
} from "../shared/index";

/* -------------------------------------------------------------------------- */
/* Search Input with animated clear button                                    */
/* -------------------------------------------------------------------------- */

export function DiagnosticsSearchInput({
  "aria-label": ariaLabel,
  className,
  clearLabel,
  onChange,
  placeholder,
  size = "sm",
  value
}: {
  "aria-label": string;
  className?: string;
  clearLabel?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  size?: "sm" | "xs";
  value: string;
}) {
  const reduced = useReducedMotion();
  const t = useAppText();
  const isXs = size === "xs";

  return (
    <div className={cn("group relative min-w-0", className)}>
      <Search
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute top-1/2 z-[1] -translate-y-1/2 text-muted-foreground/70 transition-colors duration-(--ui-duration-feedback) group-focus-within:text-foreground",
          isXs ? "left-2 h-3 w-3" : "left-2.5 h-3.5 w-3.5"
        )}
      />
      <Input
        aria-label={ariaLabel}
        className={cn(
          "w-full border-border/90 bg-card shadow-keycap focus:bg-card",
          isXs
            ? "h-6 rounded-sm pl-6 pr-6 text-[11px]"
            : "h-7 rounded-md pl-8 pr-7 text-[12px]"
        )}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        value={value}
      />
      <AnimatePresence initial={false}>
        {value ? (
          <motion.button
            {...iconMotion(reduced)}
            aria-label={clearLabel ?? t("Clear filters")}
            className={cn(
              "absolute top-1/2 flex -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
              isXs ? "right-1 h-4 w-4" : "right-1.5 h-4 w-4"
            )}
            onClick={() => onChange("")}
            type="button"
          >
            <X className="h-3 w-3" />
          </motion.button>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Segmented Switch powered by useSlidingIndicator                            */
/* -------------------------------------------------------------------------- */

export type DiagnosticsSegmentOption<T extends string> = {
  count?: number;
  label: string;
  value: T;
};

export function DiagnosticsSegmentedSwitch<T extends string>({
  "aria-label": ariaLabel,
  className,
  onChange,
  options,
  size = "sm",
  value
}: {
  "aria-label"?: string;
  className?: string;
  onChange: (value: T) => void;
  options: Array<DiagnosticsSegmentOption<T>>;
  size?: "sm" | "xs";
  value: T;
}) {
  const groupRef = useRef<HTMLDivElement>(null);
  const { animate, indicatorStyle, ready } = useSlidingIndicator(
    groupRef,
    '[data-active="true"]',
    value
  );
  const isXs = size === "xs";

  return (
    <div
      aria-label={ariaLabel}
      className={cn(
        "relative inline-flex shrink-0 items-center gap-0.5 rounded-md bg-muted p-0.5 text-muted-foreground",
        className
      )}
      data-sliding-ready={ready ? "true" : undefined}
      ref={groupRef}
      role="group"
    >
      {ready && indicatorStyle ? (
        <span
          aria-hidden="true"
          className="ui-sliding-pill rounded-sm bg-card shadow-keycap ring-1 ring-inset ring-border/40"
          data-animate={animate ? "true" : undefined}
          style={indicatorStyle}
        />
      ) : null}
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Button unstyled
            aria-pressed={active}
            className={cn(
              "relative z-[1] inline-flex cursor-pointer select-none items-center justify-center gap-1 whitespace-nowrap font-medium outline-none transition-colors duration-(--ui-duration-feedback) focus-visible:ring-2 focus-visible:ring-ring/35",
              isXs ? "h-5 rounded-sm px-2 text-[11px]" : "h-6 rounded-sm px-2.5 text-[11px]",
              active
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
              active && !ready && "bg-card shadow-keycap"
            )}
            data-active={active ? "true" : "false"}
            data-sliding-item="true"
            key={option.value}
            onClick={() => onChange(option.value)}
            type="button"
          >
            <span>{option.label}</span>
            {option.count !== undefined && option.count > 0 ? (
              <span className="font-mono text-[10px] opacity-65">{option.count}</span>
            ) : null}
          </Button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Copy Button with AnimatedIconSwap + Tooltip                                */
/* -------------------------------------------------------------------------- */

export function DiagnosticsCopyButton({
  "aria-label": ariaLabel,
  className,
  label,
  size = "xs",
  text,
  title
}: {
  "aria-label"?: string;
  className?: string;
  label?: string;
  size?: "sm" | "xs";
  text: string;
  title?: string;
}) {
  const t = useAppText();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1300);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const tooltipLabel = copied ? t("Copied") : (title ?? t("Copy"));

  const button = label ? (
    <Button
      aria-label={ariaLabel ?? tooltipLabel}
      className={cn(
        "h-6 gap-1.5 rounded-sm px-2 font-mono text-[10px] font-medium text-muted-foreground hover:text-foreground",
        copied && "border-success/25 bg-success/10 text-success hover:bg-success/15 hover:text-success",
        className
      )}
      onClick={() => {
        void copyTextToClipboard(text);
        setCopied(true);
      }}
      size="sm"
      type="button"
      variant="outline"
    >
      <span className="max-w-[120px] truncate">{label}</span>
      <AnimatedIconSwap iconKey={copied ? "copied" : "copy"}>
        {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
      </AnimatedIconSwap>
    </Button>
  ) : (
    <Button
      aria-label={ariaLabel ?? tooltipLabel}
      className={cn(
        size === "xs" ? "h-6 w-6 rounded-sm" : "h-7 w-7 rounded-md",
        copied && "border-success/25 bg-success/10 text-success hover:bg-success/15 hover:text-success",
        className
      )}
      onClick={() => {
        void copyTextToClipboard(text);
        setCopied(true);
      }}
      size="iconSm"
      type="button"
      variant="outline"
    >
      <AnimatedIconSwap iconKey={copied ? "copied" : "copy"}>
        {copied ? <Check className={size === "xs" ? "h-3 w-3" : "h-3.5 w-3.5"} /> : <Copy className={size === "xs" ? "h-3 w-3" : "h-3.5 w-3.5"} />}
      </AnimatedIconSwap>
    </Button>
  );

  return <Tooltip content={tooltipLabel}>{button}</Tooltip>;
}

/* -------------------------------------------------------------------------- */
/* Refresh Icon Button with Tooltip & tactile press                           */
/* -------------------------------------------------------------------------- */

export function DiagnosticsRefreshButton({
  "aria-label": ariaLabel,
  className,
  loading = false,
  onClick,
  title
}: {
  "aria-label": string;
  className?: string;
  loading?: boolean;
  onClick: () => void;
  title?: string;
}) {
  return (
    <Tooltip content={title ?? ariaLabel}>
      <Button
        aria-label={ariaLabel}
        className={cn("h-7 w-7 shrink-0 rounded-md", className)}
        onClick={onClick}
        size="iconSm"
        type="button"
        variant="outline"
      >
        <RefreshCw className={cn("h-3.5 w-3.5 transition-transform", loading && "animate-spin")} />
      </Button>
    </Tooltip>
  );
}

/* -------------------------------------------------------------------------- */
/* Unified KPI Summary Strip                                                  */
/* -------------------------------------------------------------------------- */

export function DiagnosticsKpiStrip({
  children,
  className,
  columns = 5
}: {
  children: ReactNode;
  className?: string;
  columns?: 4 | 5;
}) {
  return (
    <div
      className={cn(
        "grid shrink-0 grid-cols-2 divide-x divide-y divide-border/60 border-b border-border/80 bg-card sm:divide-y-0",
        columns === 4 ? "sm:grid-cols-4" : "sm:grid-cols-5",
        className
      )}
    >
      {children}
    </div>
  );
}

export function DiagnosticsKpiCell({
  accent,
  className,
  label,
  size = "default",
  sub,
  value
}: {
  accent?: "danger";
  className?: string;
  label: string;
  size?: "compact" | "default";
  sub?: string;
  value: string;
}) {
  return (
    <div className={cn("min-w-0 transition-colors duration-(--ui-duration-feedback) hover:bg-surface-subtle/50", size === "compact" ? "px-3.5 py-2" : "px-3.5 py-2.5", className)}>
      <div className="truncate text-[10px] font-medium text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-0.5 truncate font-mono font-semibold tabular-nums text-foreground",
          size === "compact" ? "text-[13px]" : "text-[15px]"
        )}
        title={value}
      >
        {value}
      </div>
      {sub ? (
        <div
          className={cn(
            "mt-0.5 truncate text-[10px] tabular-nums",
            accent === "danger" ? "font-medium text-destructive" : "text-muted-foreground"
          )}
          title={sub}
        >
          {sub}
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Animated Alert / Notice Banner                                             */
/* -------------------------------------------------------------------------- */

export function DiagnosticsAlertBanner({
  children,
  className,
  variant = "error"
}: {
  children: ReactNode;
  className?: string;
  variant?: "error" | "info" | "warning";
}) {
  const reduced = useReducedMotion();

  return (
    <motion.div
      {...fadeMotion(reduced, "popover")}
      className={cn(
        "flex shrink-0 items-start gap-2 rounded-lg border px-3 py-2 text-[12px]",
        variant === "error" && "network-error-box",
        variant === "warning" && "border-warning/25 bg-warning/10 text-[11px] text-warning",
        variant === "info" && "border-border/70 bg-muted/30 text-muted-foreground",
        className
      )}
      role={variant === "error" ? "alert" : "status"}
    >
      {variant !== "info" ? <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : null}
      <span className="min-w-0 break-words">{children}</span>
    </motion.div>
  );
}

/* -------------------------------------------------------------------------- */
/* Shimmer Loading Skeleton Rows                                              */
/* -------------------------------------------------------------------------- */

export function DiagnosticsSkeletonRows({
  label,
  rows = 6,
  variant = "logs"
}: {
  label?: string;
  rows?: number;
  variant?: "logs" | "sessions";
}) {
  return (
    <div aria-busy="true" aria-label={label} className="divide-y divide-border/50" role="status">
      {label ? <span className="sr-only">{label}</span> : null}
      {Array.from({ length: rows }, (_, index) => (
        <div
          className={cn(
            "grid items-center gap-3 px-3.5 py-3",
            variant === "logs"
              ? "grid-cols-[88px_72px_minmax(0,1.5fr)_100px_76px]"
              : "grid-cols-[minmax(180px,1.4fr)_minmax(140px,1.1fr)_120px_104px_84px]"
          )}
          key={index}
          style={{ opacity: Math.max(0.35, 1 - index * 0.1) }}
        >
          <div className="provider-skeleton-shimmer h-3.5 w-3/4 rounded" />
          <div className="provider-skeleton-shimmer h-3.5 w-2/3 rounded" />
          <div className="space-y-1.5">
            <div className="provider-skeleton-shimmer h-3.5 w-3/5 rounded" />
            <div className="provider-skeleton-shimmer h-2.5 w-2/5 rounded" />
          </div>
          <div className="provider-skeleton-shimmer ml-auto h-3.5 w-16 rounded" />
          <div className="provider-skeleton-shimmer ml-auto h-3.5 w-12 rounded" />
        </div>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Unified Empty State                                                        */
/* -------------------------------------------------------------------------- */

export function DiagnosticsEmptyState({
  action,
  className,
  description,
  icon,
  title
}: {
  action?: ReactNode;
  className?: string;
  description?: string;
  icon?: ReactNode;
  title: string;
}) {
  const reduced = useReducedMotion();

  return (
    <motion.div
      {...fadeMotion(reduced, "popover")}
      className={cn("flex min-h-[220px] flex-col items-center justify-center gap-2 px-4 py-8 text-center text-[12px]", className)}
    >
      {icon ? (
        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border/80 bg-muted/40 text-muted-foreground/70">
          {icon}
        </div>
      ) : null}
      <div className="mt-0.5 font-medium text-foreground/85">{title}</div>
      {description ? (
        <div className="max-w-[340px] text-[11px] leading-4 text-muted-foreground">{description}</div>
      ) : null}
      {action ? <div className="mt-1.5">{action}</div> : null}
    </motion.div>
  );
}

/* -------------------------------------------------------------------------- */
/* Tab Panel Crossfade Wrapper                                                */
/* -------------------------------------------------------------------------- */

export function DiagnosticsTabMotion({
  children,
  className,
  tabKey
}: {
  children: ReactNode;
  className?: string;
  tabKey: string | number;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      {...tabContentMotion(reduced)}
      className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", className)}
      key={String(tabKey)}
    >
      {children}
    </motion.div>
  );
}

/* -------------------------------------------------------------------------- */
/* Unified Interactive JSON Tree (shared by Logs & Observability)             */
/* -------------------------------------------------------------------------- */

export function DiagnosticsJsonTree({
  className,
  defaultExpandRoot = true,
  expandedPaths,
  onToggle,
  previewLimit = jsonContainerPreviewLimit,
  value
}: {
  className?: string;
  defaultExpandRoot?: boolean;
  expandedPaths?: Set<string>;
  onToggle?: (path: string) => void;
  previewLimit?: number;
  value: unknown;
}) {
  const [internalExpanded, setInternalExpanded] = useState<Set<string>>(() =>
    defaultExpandRoot ? new Set(["$"]) : new Set()
  );

  const isControlled = expandedPaths !== undefined && onToggle !== undefined;
  const activeExpanded = isControlled ? expandedPaths : internalExpanded;
  const toggleInternal = useCallback((path: string) => {
    setInternalExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  return (
    <div className={cn("network-code min-h-0 flex-1 overflow-auto p-3.5 font-mono text-[11px] leading-[1.6]", className)}>
      <JsonTreeNode
        depth={0}
        expandedPaths={activeExpanded}
        onToggle={isControlled ? onToggle : toggleInternal}
        path="$"
        previewLimit={previewLimit}
        value={value}
      />
    </div>
  );
}

const JsonTreeNode = memo(function JsonTreeNodeContent({
  depth,
  expandedPaths,
  label,
  labelKind = "key",
  onToggle,
  path,
  previewLimit,
  trailingComma = false,
  value
}: {
  depth: number;
  expandedPaths?: Set<string>;
  label?: string;
  labelKind?: "index" | "key";
  onToggle: (path: string) => void;
  path: string;
  previewLimit: number;
  trailingComma?: boolean;
  value: unknown;
}) {
  const t = useAppText();

  if (!isJsonContainer(value)) {
    return (
      <div
        className="min-w-0 rounded px-1 whitespace-pre-wrap break-words transition-colors duration-(--ui-duration-feedback) hover:bg-muted/35"
        style={{ paddingLeft: depth * 16 + 4 }}
      >
        <span className="inline-block w-5" />
        {label !== undefined ? <JsonTreeLabel kind={labelKind} label={label} /> : null}
        <JsonPrimitiveValue value={value} />
        {trailingComma ? <span className="text-muted-foreground">,</span> : null}
      </div>
    );
  }

  const expanded = expandedPaths !== undefined && expandedPaths.has(path);
  const open = Array.isArray(value) ? "[" : "{";
  const close = Array.isArray(value) ? "]" : "}";
  const entryCount = jsonContainerEntryCount(value, previewLimit + 1);
  const visibleEntries = expanded ? jsonContainerPreviewEntries(value, previewLimit) : [];
  const hasHiddenEntries = expanded && entryCount > visibleEntries.length;

  if (entryCount === 0) {
    return (
      <div
        className="min-w-0 rounded px-1 whitespace-pre-wrap break-words hover:bg-muted/35"
        style={{ paddingLeft: depth * 16 + 4 }}
      >
        <span className="inline-block w-5" />
        {label !== undefined ? <JsonTreeLabel kind={labelKind} label={label} /> : null}
        <span className="text-muted-foreground">{open}{close}</span>
        {trailingComma ? <span className="text-muted-foreground">,</span> : null}
      </div>
    );
  }

  return (
    <div className="min-w-0">
      <div
        className="min-w-0 rounded px-1 whitespace-pre-wrap break-words transition-colors duration-(--ui-duration-feedback) hover:bg-muted/35"
        style={{ paddingLeft: depth * 16 + 4 }}
      >
        <Button unstyled
          aria-expanded={expanded}
          aria-label={expanded ? `${t("Collapse")} JSON` : `${t("Expand")} JSON`}
          className="mr-1 inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded text-muted-foreground align-[-2px] outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30"
          onClick={() => onToggle(path)}
          title={expanded ? t("Collapse") : t("Expand")}
          type="button"
        >
          <ChevronRight
            className={cn(
              "h-3 w-3 transition-transform duration-(--ui-duration-popover)",
              expanded && "rotate-90"
            )}
          />
        </Button>
        {label !== undefined ? <JsonTreeLabel kind={labelKind} label={label} /> : null}
        <span className="text-muted-foreground">{open}</span>
        {!expanded ? (
          <>
            <span className="text-subtle-foreground"> {jsonContainerPreviewSummary(value, entryCount, previewLimit)} </span>
            <span className="text-muted-foreground">{close}</span>
            {trailingComma ? <span className="text-muted-foreground">,</span> : null}
          </>
        ) : null}
      </div>
      {expanded ? (
        <div className="ui-disclosure-enter">
          {visibleEntries.map(([key, childValue], index) => {
            const childPath = jsonChildPath(path, key);
            // Leaves and collapsed siblings need no updates when another branch expands.
            return (
              <JsonTreeNode
                depth={depth + 1}
                expandedPaths={expandedPaths.has(childPath) ? expandedPaths : undefined}
                key={`${path}/${key}`}
                label={key}
                labelKind={Array.isArray(value) ? "index" : "key"}
                onToggle={onToggle}
                path={childPath}
                previewLimit={previewLimit}
                trailingComma={index < visibleEntries.length - 1 || hasHiddenEntries}
                value={childValue}
              />
            );
          })}
          {hasHiddenEntries ? (
            <div className="text-subtle-foreground min-w-0 whitespace-pre-wrap break-words" style={{ paddingLeft: (depth + 1) * 16 + 4 }}>
              <span className="inline-block w-5" />
              <span>{jsonContainerHiddenSummary(value, visibleEntries.length)}</span>
            </div>
          ) : null}
          <div className="min-w-0 whitespace-pre-wrap break-words" style={{ paddingLeft: depth * 16 + 4 }}>
            <span className="inline-block w-5" />
            <span className="text-muted-foreground">{close}</span>
            {trailingComma ? <span className="text-muted-foreground">,</span> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
});

function JsonTreeLabel({ kind, label }: { kind: "index" | "key"; label: string }) {
  return (
    <>
      <span className={kind === "index" ? "text-subtle-foreground" : "text-info"}>
        {kind === "index" ? label : JSON.stringify(label)}
      </span>
      <span className="text-muted-foreground">: </span>
    </>
  );
}

function JsonPrimitiveValue({ value }: { value: unknown }) {
  if (typeof value === "string") {
    return <span className="text-success">{JSON.stringify(value)}</span>;
  }
  if (typeof value === "number") {
    return <span className="text-info">{String(value)}</span>;
  }
  if (typeof value === "boolean") {
    return <span className="text-violet">{String(value)}</span>;
  }
  if (value === null) {
    return <span className="text-subtle-foreground">null</span>;
  }
  return <span>{String(value)}</span>;
}

export function jsonContainerEntryCount(value: Record<string, unknown> | unknown[], limit = Number.POSITIVE_INFINITY): number {
  if (Array.isArray(value)) {
    return jsonArrayEntryCount(value);
  }
  let count = 0;
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    count += 1;
    if (count >= limit) return count;
  }
  return count;
}

function jsonContainerPreviewEntries(value: Record<string, unknown> | unknown[], limit: number): Array<[string, unknown]> {
  if (Array.isArray(value)) {
    return value.slice(0, limit).map((item, index) => [String(index), item]);
  }
  const entries: Array<[string, unknown]> = [];
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    entries.push([key, value[key]]);
    if (entries.length >= limit) break;
  }
  return entries;
}

function jsonContainerPreviewSummary(value: Record<string, unknown> | unknown[], count: number, limit: number): string {
  if (Array.isArray(value)) {
    return `Array(${count})`;
  }
  return count > limit ? `Object(${limit}+)` : `Object(${count})`;
}

function jsonContainerHiddenSummary(value: Record<string, unknown> | unknown[], visibleCount: number): string {
  if (Array.isArray(value)) {
    return `... ${formatCompactNumber(Math.max(0, jsonArrayEntryCount(value) - visibleCount))}`;
  }
  return "...";
}
