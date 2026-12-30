import { Fragment, type ReactNode } from "react";
import { Globe } from "lucide-react";
import { cn } from "@/lib/utils";

type ExtensionCardProps = {
  actions?: ReactNode;
  author?: string;
  badge?: ReactNode;
  chips?: ReactNode;
  className?: string;
  "data-theme-plugin"?: string;
  description?: ReactNode;
  enabled: boolean;
  footerEnd?: ReactNode;
  homepage?: string;
  icon: ReactNode;
  meta?: ReactNode;
  repository?: string;
  subtitle?: ReactNode;
  subtitleIcon?: ReactNode;
  subtitleMono?: boolean;
  subtitleTitle?: string;
  title: string;
  titleSuffix?: ReactNode;
  version?: string;
};

function safeHttpUrl(value?: string): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function urlHostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return url;
  }
}

function isGithubUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "github.com" || host === "www.github.com";
  } catch {
    return false;
  }
}

function formatVersionLabel(version?: string): string | undefined {
  const trimmed = version?.trim();
  if (!trimmed) return undefined;
  return /^v/i.test(trimmed) ? trimmed : `v${trimmed}`;
}

function openExternalUrl(url: string) {
  if (typeof window !== "undefined" && window.miwu?.openExternal) {
    void window.miwu.openExternal(url).catch(() => undefined);
    return;
  }
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="currentColor" viewBox="0 0 16 16">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8" />
    </svg>
  );
}

function ExtensionMetaLink({
  href,
  icon,
  label
}: {
  href: string;
  icon: ReactNode;
  label: string;
}) {
  return (
    <a
      className="inline-flex max-w-full items-center gap-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      href={href}
      onClick={(event) => {
        if (typeof window !== "undefined" && window.miwu?.openExternal) {
          event.preventDefault();
          openExternalUrl(href);
        }
      }}
      rel="noopener noreferrer"
      target="_blank"
      title={href}
    >
      {icon}
      <span className="truncate">{label}</span>
    </a>
  );
}

export function ExtensionCard({
  actions,
  author,
  badge,
  chips,
  className,
  "data-theme-plugin": themePluginId,
  description,
  enabled,
  footerEnd,
  homepage,
  icon,
  meta,
  repository,
  subtitle,
  subtitleIcon,
  subtitleMono = false,
  subtitleTitle,
  title,
  titleSuffix,
  version
}: ExtensionCardProps) {
  const normalizedAuthor = author?.trim() || undefined;
  const normalizedVersion = formatVersionLabel(version);
  const repositoryUrl = safeHttpUrl(repository);
  const rawHomepageUrl = safeHttpUrl(homepage);
  const homepageUrl =
    rawHomepageUrl && (!repositoryUrl || rawHomepageUrl.replace(/\/+$/, "") !== repositoryUrl.replace(/\/+$/, ""))
      ? rawHomepageUrl
      : undefined;

  const headerMetaItems: Array<{ key: string; node: ReactNode }> = [];
  if (normalizedAuthor) {
    headerMetaItems.push({
      key: "author",
      node: (
        <span className="truncate font-medium text-muted-foreground" title={normalizedAuthor}>
          {normalizedAuthor}
        </span>
      )
    });
  }
  if (normalizedVersion) {
    headerMetaItems.push({
      key: "version",
      node: <span className="tabular-nums">{normalizedVersion}</span>
    });
  }
  if (repositoryUrl) {
    const github = isGithubUrl(repositoryUrl);
    headerMetaItems.push({
      key: "repository",
      node: (
        <ExtensionMetaLink
          href={repositoryUrl}
          icon={github ? <GitHubMark className="size-3 shrink-0" /> : <Globe className="size-3 shrink-0" />}
          label={github ? "GitHub" : urlHostLabel(repositoryUrl)}
        />
      )
    });
  }
  if (homepageUrl) {
    headerMetaItems.push({
      key: "homepage",
      node: (
        <ExtensionMetaLink
          href={homepageUrl}
          icon={<Globe className="size-3 shrink-0" />}
          label={urlHostLabel(homepageUrl)}
        />
      )
    });
  }
  if (titleSuffix) {
    headerMetaItems.push({
      key: "suffix",
      node: titleSuffix
    });
  }

  return (
    <article
      className={cn(
        "ui-extension-card relative flex w-full min-w-0 flex-col justify-between overflow-hidden rounded-xl border-[0.5px] bg-card text-card-foreground shadow-card focus-within:border-border-strong",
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
              <h3
                className={cn(
                  "min-w-0 flex-1 line-clamp-2 break-words text-[13px] font-semibold leading-[1.35] tracking-[-0.01em] transition-colors duration-(--ui-duration-press)",
                  enabled ? "text-foreground" : "text-foreground/75"
                )}
                title={title}
              >
                {title}
              </h3>
              {badge ? <div className="flex shrink-0 items-center gap-1.5">{badge}</div> : null}
            </div>
            {headerMetaItems.length > 0 ? (
              <div
                className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-4 text-muted-foreground"
                data-extension-meta=""
              >
                {headerMetaItems.map((item, index) => (
                  <Fragment key={item.key}>
                    {index > 0 ? <span aria-hidden="true" className="text-muted-foreground/45">·</span> : null}
                    {item.node}
                  </Fragment>
                ))}
              </div>
            ) : null}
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
