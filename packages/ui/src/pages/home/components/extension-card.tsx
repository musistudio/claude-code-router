import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type ExtensionCardProps = {
  actions?: ReactNode;
  badge?: ReactNode;
  chips?: ReactNode;
  className?: string;
  "data-theme-plugin"?: string;
  description?: ReactNode;
  enabled: boolean;
  footerEnd?: ReactNode;
  icon: ReactNode;
  meta?: ReactNode;
  subtitle?: ReactNode;
  subtitleIcon?: ReactNode;
  subtitleMono?: boolean;
  subtitleTitle?: string;
  title: string;
  titleSuffix?: ReactNode;
};

export function ExtensionCard({
  actions,
  badge,
  chips,
  className,
  "data-theme-plugin": themePluginId,
  description,
  enabled,
  footerEnd,
  icon,
  meta,
  subtitle,
  subtitleIcon,
  subtitleMono = false,
  subtitleTitle,
  title,
  titleSuffix
}: ExtensionCardProps) {
  return (
    <article
      className={cn(
        "ui-extension-card group/ext-card relative flex w-full min-w-0 flex-col justify-between overflow-hidden rounded-xl border-[0.5px] bg-card text-card-foreground shadow-card hover:border-border-strong hover:shadow-card-hover focus-within:border-border-strong",
        !enabled && "bg-card/80",
        className
      )}
      data-enabled={enabled ? "true" : "false"}
      data-extension-card=""
      data-theme-plugin={themePluginId}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 pb-3.5">
        <div className="flex min-w-0 items-start gap-3">
          {icon}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <h3
                  className={cn(
                    "line-clamp-2 break-words text-[13px] font-semibold leading-[1.35] tracking-[-0.01em] transition-colors duration-(--ui-duration-press)",
                    enabled ? "text-foreground" : "text-foreground/75"
                  )}
                  title={title}
                >
                  {title}
                </h3>
                {titleSuffix ? (
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    {titleSuffix}
                  </div>
                ) : null}
              </div>
              {badge ? <div className="flex shrink-0 items-center gap-1.5 pt-0.5">{badge}</div> : null}
            </div>
          </div>
        </div>

        {subtitle ? (
          <div
            className={cn(
              "flex min-w-0 items-center gap-1.5 rounded-md bg-muted/55 px-2.5 py-1.5 text-[11px] leading-4 text-muted-foreground",
              subtitleMono && "font-mono text-[10.5px]"
            )}
            title={subtitleTitle}
          >
            {subtitleIcon ? <span className="shrink-0 text-muted-foreground/75">{subtitleIcon}</span> : null}
            <span className="min-w-0 truncate">{subtitle}</span>
          </div>
        ) : null}

        {description ? (
          <p className="line-clamp-2 text-[12px] leading-[1.45] text-muted-foreground">
            {description}
          </p>
        ) : null}

        {meta ? <div className="min-w-0">{meta}</div> : null}

        {chips ? (
          <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-0.5">
            {chips}
          </div>
        ) : null}
      </div>

      <div
        className="flex min-h-[46px] flex-wrap items-center justify-between gap-2 border-t border-border/55 bg-surface-subtle/50 px-3.5 py-2"
        data-extension-footer=""
      >
        <div className="flex min-w-0 items-center gap-1.5">{actions}</div>
        <div className="flex shrink-0 items-center gap-2.5">{footerEnd}</div>
      </div>
    </article>
  );
}

export function ExtensionIconTile({
  active,
  children,
  className,
  tone = "default"
}: {
  active: boolean;
  children: ReactNode;
  className?: string;
  tone?: "blue" | "default" | "indigo" | "teal";
}) {
  const activeTone =
    tone === "indigo"
      ? "border-indigo/25 bg-indigo/10 text-indigo"
      : tone === "blue"
        ? "border-info/25 bg-info/10 text-info"
        : tone === "teal"
          ? "border-cyan/25 bg-cyan/10 text-cyan"
          : "border-primary/15 bg-primary/10 text-primary";

  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border transition-[background-color,border-color,color,opacity,filter] duration-(--ui-duration-press)",
        active ? activeTone : "border-border/70 bg-muted/80 text-muted-foreground",
        className
      )}
    >
      {children}
    </div>
  );
}

export function ExtensionChip({
  children,
  className,
  title,
  tone = "neutral"
}: {
  children: ReactNode;
  className?: string;
  title?: string;
  tone?: "accent" | "neutral" | "success" | "warning";
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium leading-4",
        tone === "neutral" && "border-border/65 bg-secondary/75 text-muted-foreground",
        tone === "accent" && "border-primary/15 bg-primary/8 text-foreground/85",
        tone === "success" && "border-success/25 bg-success/10 text-success",
        tone === "warning" && "border-warning/25 bg-warning/10 text-warning",
        className
      )}
      title={title}
    >
      {children}
    </span>
  );
}
