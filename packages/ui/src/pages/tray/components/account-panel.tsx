import { Button } from "@/components/ui/button";
import { fallbackAccountColor, readAccountIconColor } from "./account-color";
import { useMemo, useState, type ReactNode, type CSSProperties } from "react";
import {
  accountMetersForDisplay, accountSnapshotKey, accountSnapshotLabel, calculateMeterPace, compareAccountSnapshots, formatAccountMeterTitle, formatAccountMeterValue,
  inferQuotaWindowDurationMs, isAccountManualResetMeter, remainingResetCount, LoaderCircle, meterProgress, meterRemainingRatio, meterValidityProgress, ProviderAccountMeter, ProviderAccountSnapshot, RefreshCw, resolveTrayProviderIcon, TrayComponentVariants,
  useTrayErrorText, useTrayText
} from "../shared";
import type { GatewayProviderConfig } from "@miwu/core/contracts/app";
import { RadialMetric } from "./widgets";

export function useAccountTiles(snapshots: ProviderAccountSnapshot[], configuredProviders: GatewayProviderConfig[]) {
  const [icons, setIcons] = useState<Record<string, string>>({});
  function onColor(url: string, color: string) {
    setIcons(current => current[url] === color ? current : { ...current, [url]: color });
  }
  const tiles = useMemo(() => snapshots.map(snapshot => {
    const meters = snapshot.meters.filter(meter => {
      if (meter.id === "codex_lifetime_tokens" || meter.id === "codex_peak_daily_tokens") return false;
      // Older cached snapshots can still contain Codex's empty, limit-only slot.
      if (meter.id === "codex_primary_quota" || meter.id === "codex_secondary_quota") {
        return meter.remaining !== undefined || meter.used !== undefined;
      }
      return true;
    });
    if (meters.length !== snapshot.meters.length) snapshot = { ...snapshot, meters };
    return { snapshot, iconUrl: resolveSnapshotIconUrl(snapshot, configuredProviders) };
  }), [snapshots, configuredProviders]);
  return tiles.map(({ snapshot, iconUrl }) => {
    const accent = (iconUrl && icons[iconUrl]) || fallbackAccountColor(snapshot.provider);
    return { snapshot, iconUrl, onColor, style: { "--tray-auto-brand": accent, "--tray-brand": accent } as CSSProperties };
  });
}

export function AccountSummaryPanel({
  accountProviders,
  configuredProviders = [],
  onRefresh,
  refreshing = false,
  snapshots,
  variant
}: {
  accountProviders?: string[];
  configuredProviders?: GatewayProviderConfig[];
  onRefresh?: () => void | Promise<void>;
  refreshing?: boolean;
  snapshots: ProviderAccountSnapshot[];
  variant: TrayComponentVariants["account"];
}) {
  const t = useTrayText();
  const selectedSnapshots = useMemo(() => accountSnapshotsForDisplay(snapshots, accountProviders), [snapshots, accountProviders]);

  const accounts = useAccountTiles(selectedSnapshots, configuredProviders);
  if (selectedSnapshots.length === 0) {
    return (
      <div className="tray-panel-subtle px-3 py-3 text-center text-[11px] font-medium tray-text-muted">
        {t("No account data configured")}
      </div>
    );
  }

  const single = selectedSnapshots.length === 1;
  const topStatus = selectedSnapshots[0].status ?? "unsupported";
  const inlineName = single && variant !== "stacked";
  const title = inlineName ? accountSnapshotLabel(selectedSnapshots[0]) : t("Account");
  const singleIconUrl = inlineName ? accounts[0].iconUrl : undefined;

  return (
    <div className="tray-panel px-2 py-2.5" style={inlineName ? accounts[0].style : undefined} data-account-status={topStatus}>
      <div className="mb-2 flex min-w-0 items-center justify-between gap-2 pl-1">
        <div className="flex min-w-0 items-center gap-2">
          {single && singleIconUrl ? <AccountProviderAvatar key={singleIconUrl} iconUrl={singleIconUrl} onColor={accounts[0].onColor} /> : null}
          <div className="flex min-w-0 items-baseline gap-1.5">
            <h3 className="tray-account-name tray-text truncate text-[11.5px] font-semibold leading-tight">{title}</h3>
            {inlineName && <AccountAlert status={topStatus} />}
            {!single ? (
              <span className="tray-text-muted shrink-0 text-[10.5px]">
                {selectedSnapshots.length} {t("accounts selected")}
              </span>
            ) : null}
          </div>
        </div>
        <Button unstyled
          aria-label={t("Refresh")}
          className="tray-account-refresh tray-focusable inline-flex h-6 w-6 shrink-0 appearance-none items-center justify-center p-0 shadow-none disabled:cursor-not-allowed disabled:opacity-40"
          data-account-status={topStatus}
          disabled={refreshing || !onRefresh}
          title={t("Refresh")}
          type="button"
          onClick={() => {
            void onRefresh?.();
          }}
        >
          {refreshing ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
        </Button>
      </div>

      <div className={selectedSnapshots.length > 1 ? "space-y-2.5" : undefined}>
        {accounts.map(({ snapshot, iconUrl, style, onColor }) => (
          <AccountSnapshotBlock
            iconUrl={iconUrl}
            style={style}
            onColor={onColor}
            key={accountSnapshotKey(snapshot)}
            showLabel={!inlineName}
            snapshot={snapshot}
            variant={variant}
          />
        ))}
      </div>
    </div>
  );
}

function resolveSnapshotIconUrl(
  snapshot: ProviderAccountSnapshot,
  configuredProviders: GatewayProviderConfig[]
): string | undefined {
  const matched = configuredProviders.find(
    (provider) => provider.name.trim().toLowerCase() === snapshot.provider.trim().toLowerCase()
  );
  return resolveTrayProviderIcon(matched ?? { models: [], name: snapshot.provider });
}

function AccountAlert({ status }: { status: ProviderAccountSnapshot["status"] }) {
  const t = useTrayText();
  if (status !== "warning" && status !== "critical" && status !== "error") return null;
  return <span className="tray-account-alert" data-status={status}>{t(status)}</span>;
}

type IconColorHandler = (url: string, color: string) => void;

function AccountProviderAvatar({ iconUrl, onColor }: { iconUrl: string; onColor: IconColorHandler }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return null;
  }
  return (
    <img
      alt=""
      className="h-4 w-4 shrink-0 rounded object-contain"
      src={iconUrl}
      onLoad={({ currentTarget }) => {
        const color = readAccountIconColor(currentTarget);
        if (color) onColor(iconUrl, color);
      }}
      onError={() => setFailed(true)}
    />
  );
}

function accountSnapshotsForDisplay(
  snapshots: ProviderAccountSnapshot[],
  accountProviders: string[] | undefined
): ProviderAccountSnapshot[] {
  const selected = new Set((accountProviders ?? []).map((provider) => provider.trim()).filter(Boolean));
  return snapshots
    .filter((snapshot) => snapshot.meters.length > 0 || snapshot.status === "error")
    .filter((snapshot) => selected.size === 0 || selected.has(accountSnapshotKey(snapshot)) || selected.has(snapshot.provider))
    .sort(compareAccountSnapshots);
}

export function AccountSnapshotBlock({
  actions,
  children,
  iconUrl,
  style,
  onColor,
  showLabel,
  snapshot,
  variant,
  meters = accountMetersForDisplay(snapshot, variant === "stacked" ? 3 : 2)
}: {
  meters?: ProviderAccountMeter[];
  actions?: ReactNode;
  children?: ReactNode;
  iconUrl?: string;
  style: CSSProperties;
  onColor: IconColorHandler;
  showLabel: boolean;
  snapshot: ProviderAccountSnapshot;
  variant: TrayComponentVariants["account"];
}) {
  const t = useTrayText();
  const formatError = useTrayErrorText();
  const paired = meters.length >= 2 && inferQuotaWindowDurationMs(meters[0]) === 168 * 3_600_000
    && inferQuotaWindowDurationMs(meters[1]) === 5 * 3_600_000;

  return (
    <div
      className="tray-account-tile min-w-0"
      data-account-variant={variant}
      style={style}
      data-account-status={snapshot.status}
    >
      {showLabel ? (
        <div className="mb-1.5 flex min-w-0 items-center gap-1.5">
          {iconUrl ? <AccountProviderAvatar key={iconUrl} iconUrl={iconUrl} onColor={onColor} /> : null}
          <div className="tray-account-name tray-text truncate text-[11px] font-medium">{accountSnapshotLabel(snapshot)}</div>
          <AccountAlert status={snapshot.status} />
          {actions}
        </div>
      ) : null}
      <div className="tray-account-meters">
        {snapshot.meters.length === 1 && meters[0]?.kind === "balance" ? (
          <AccountBalance meter={meters[0]} iconUrl={iconUrl} />
        ) : variant === "stacked" && meters.length ? (
          <StackedAccountMeters meters={meters} />
        ) : paired ? (
          <LinkedQuotaMeters meters={meters} variant={variant} />
        ) : meters.length > 0 ? (
          <AccountMeters meters={meters} variant={variant} />
        ) : (
          <div className="tray-text-muted truncate text-[11px]">
            {snapshot.message || snapshot.errors?.[0]?.message
              ? formatError(snapshot.message || snapshot.errors?.[0]?.message)
              : t("Unavailable")}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

function AccountBalance({ meter, iconUrl }: { meter: ProviderAccountMeter; iconUrl?: string }) {
  const t = useTrayText();
  const label = formatAccountMeterTitle(meter, t);
  const amount = formatAccountMeterValue(meter, t);
  return (
    <div className="tray-balance">
      <div className="min-w-0">
        <div className="tray-text-secondary truncate text-[11px] font-medium" title={label}>{label}</div>
        <div className="tray-balance-amount tray-num tray-text" data-long={amount.length > 10}>{amount}</div>
      </div>
      {iconUrl && amount.length <= 10 && (
        <img
          key={iconUrl}
          aria-hidden="true"
          alt=""
          src={iconUrl}
          onLoad={({ currentTarget: image }) => {
            // Keep custom raster marks within their native resolution on Retina displays.
            if (!/^(data:image\/svg\+xml)|\.svg(?:[?#]|$)/i.test(iconUrl)) {
              image.style.maxWidth = `${Math.floor(image.naturalWidth / (window.devicePixelRatio || 1))}px`;
            }
            image.style.visibility = "visible";
          }}
        />
      )}
    </div>
  );
}

function QuotaBranch() {
  // Extend only the straight stem when the parent contains a bar or pace label.
  return (
    <svg aria-hidden="true" className="tray-quota-branch" width="14" fill="none"
      stroke="currentColor" strokeWidth="1.25" strokeLinecap="round">
      <line x1="1" y1="1" x2="1" y2="100%" />
      <svg y="100%" overflow="visible">
        <path d="M1 0 C1 3 1 5 2.5 6.5 S6 8 9 8 H13" />
      </svg>
    </svg>
  );
}

function StackedAccountMeters({ meters }: {
  meters: ProviderAccountMeter[];
}) {
  const t = useTrayText();
  const [active, setActive] = useState<string>();
  const items = meters.map((meter) => {
    const ratio = meterRemainingRatio(meter);
    const label = formatAccountMeterTitle(meter, t);
    const value = formatAccountMeterValue(meter, t);
    const resets = isAccountManualResetMeter(meter) ? remainingResetCount(meter) : undefined;
    const hours = (inferQuotaWindowDurationMs(meter) ?? 0) / 3_600_000;
    const period = hours && hours % 24 === 0 ? `${hours / 24}d` : hours ? `${hours}h` : "";
    return { id: meter.id, resets, hours, period, label, value, ratio, title: `${label} · ${value}` };
  });
  // The two windows have independent denominators, even when both consume the same usage.
  const [short, long] = items.filter(item => item.ratio !== undefined)
    .sort((a, b) => a.hours - b.hours);
  const outer = long ?? short;
  const inner = long ? short : undefined;
  const nested = outer?.hours === 168 && inner?.hours === 5;
  const rows = nested ? [outer, inner, ...items.filter(item => item !== outer && item !== inner)] : items;
  const linked = nested && active === inner.id;
  const cards = items.find(item => item.resets !== undefined);
  const selected = items.find(item => item.id === active) ?? short;
  const color = (item: typeof items[number]) =>
    item === outer ? "var(--tray-brand)" : item === inner ? "var(--tray-brand-secondary)" : "var(--tray-text)";
  const rings = [
    { layer: "outer", item: outer, width: 6.5, path: "M17 72 A40 40 0 1 1 79 72" },
    { layer: "inner", item: inner, width: 4.5, path: "M24.75 65.75 A30 30 0 1 1 71.25 65.75" }
  ];

  return (
    <div className="tray-account-stack" onPointerLeave={() => setActive(undefined)}>
      {outer && selected ? (
        <svg viewBox="0 0 96 96" width="90" height="90" aria-hidden="true" onPointerLeave={() => setActive(undefined)}>
          {rings.map(({ layer, item, width, path }) => item && (
            <g key={layer} data-layer={layer} fill="none" stroke={color(item)}
              strokeWidth={width + (active === item.id ? 2 : linked ? 1.25 : 0)} strokeLinecap="round"
              data-linked={linked}
              onPointerEnter={() => setActive(item.id)}>
              <title>{item.title}</title>
              <path d={path} opacity=".16" />
              <path d={path} pathLength="1" strokeDasharray="1" strokeDashoffset={1 - (item.ratio ?? 0)}
                opacity={item.ratio ? 1 : 0} />
            </g>
          ))}
          {cards && cards.resets !== undefined ? (
            <g data-layer="dots" fill="var(--tray-brand)" onPointerEnter={() => setActive(cards.id)}>
              <title>{cards.title}</title>
              <rect x="21" y="76" width="54" height="18" fill="transparent" />
              {[27, 41, 55, 69].map((x, i) => (
                <circle key={x} cx={x} cy={i === 0 || i === 3 ? 81 : 86}
                  r={active === cards.id ? 4.6 : 3.9} style={{ animationDelay: `${180 + i * 65}ms` }}
                  opacity={i < (cards.resets ?? 0) ? 1 : 0.16} />
              ))}
            </g>
          ) : null}
          <g data-layer="center" textAnchor="middle" onPointerEnter={() => setActive(undefined)}>
            <text className="tray-num" x="48" y={selected.period ? 49 : 52}
              fontSize={Math.min(16, 80 / selected.value.length)} fontWeight="650" fill="var(--tray-text)">{selected.value}</text>
            <text x="48" y="62" fontSize="10" fill="var(--tray-text-secondary)">{selected.period}</text>
          </g>
        </svg>
      ) : null}
      <div className="min-w-0 flex-1" onPointerLeave={() => setActive(undefined)}>
        {rows.map(item => (
          <div className="tray-focusable" key={item.id} title={item.title} tabIndex={0}
            data-window={nested ? item === inner ? "child" : item === outer ? "parent" : undefined : undefined}
            data-linked={linked && item === outer}
            aria-label={nested && item === inner ? `${outer.label} › ${item.title}` : item.title}
            data-active={active === item.id} onPointerEnter={() => setActive(item.id)}
            onFocus={() => setActive(item.id)} onBlur={() => setActive(undefined)}>
            {nested && item === outer && <QuotaBranch />}
            {outer ? <i style={{ background: color(item) }} /> : null}
            <span className="tray-text-secondary truncate text-[10.5px]">{item.label}</span>
            <span className="tray-num tray-text ml-auto truncate text-[12px] font-semibold">{item.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function LinkedQuotaMeters({ meters, variant }: {
  meters: ProviderAccountMeter[];
  variant: TrayComponentVariants["account"];
}) {
  const t = useTrayText();
  const [week, session, resets] = meters;
  const parent = formatAccountMeterTitle(week, t);
  const radial = variant === "ring" || variant === "arc";
  return (
    <>
      <div className="tray-quota-pair" data-variant={variant}>
        {radial && (
          <div className="tray-quota-dial" aria-hidden="true">
            {[week, session].map(meter => {
              const ratio = meterRemainingRatio(meter);
              return ratio === undefined ? null : (
                <div key={meter.id} data-period={meter === week ? "week" : "session"}>
                  <RadialMetric color={meter === week ? "var(--tray-brand)" : "var(--tray-brand-secondary)"}
                    label={formatAccountMeterTitle(meter, t)} showCenter={false} value={ratio} variant={variant} />
                </div>
              );
            })}
            <span className="tray-num tray-text">{formatAccountMeterValue(session, t)}</span>
          </div>
        )}
        <div className="tray-quota-rows">
          {[week, session].map(meter => {
            const child = meter === session;
            const label = formatAccountMeterTitle(meter, t);
            const title = `${child ? parent + " › " : ""}${label} · ${formatAccountMeterValue(meter, t)}`;
            return (
              <div key={meter.id} className="tray-focusable" data-window={child ? "child" : "parent"}
                tabIndex={0} title={title} aria-label={title}>
                {!child && <QuotaBranch />}
                <i aria-hidden="true" />
                {variant === "bar" ? <AccountMeters meters={[meter]} variant={variant} /> : (
                  <div className="tray-quota-line">
                    <span className="truncate">{label}</span>
                    {!radial && meterProgress(meter) !== undefined && (
                      <div className="tray-progress-track">
                        <div className="tray-progress-fill" style={{ width: `${meterProgress(meter)}%` }} />
                      </div>
                    )}
                    <span className="tray-num tray-text">{formatAccountMeterValue(meter, t)}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {resets ? (
        <div className="tray-quota-resets" title={formatAccountMeterTitle(resets, t)}>
          <span className="tray-text-secondary truncate">{formatAccountMeterTitle(resets, t)}</span>
          <span className="tray-num tray-text shrink-0 font-semibold">{formatAccountMeterValue(resets, t)}</span>
        </div>
      ) : null}
    </>
  );
}

export function AccountMeters({
  meters,
  variant
}: {
  meters: ProviderAccountMeter[];
  variant: TrayComponentVariants["account"];
}) {
  const t = useTrayText();

  if (variant === "compact") {
    return (
      <div className={meters.length > 1 ? "grid grid-cols-2 divide-x divide-[var(--tray-hairline)]" : undefined}>
        {meters.map((meter, index) => {
          const progress = meterProgress(meter) ?? meterValidityProgress(meter);
          return (
            <div className={`min-w-0 ${meters.length === 1 ? "" : index === 0 ? "pr-2.5" : "pl-2.5"}`} key={meter.id}>
              <div className="tray-text-secondary truncate text-[10.5px]">{formatAccountMeterTitle(meter, t)}</div>
              <div className="tray-num tray-text mt-0.5 truncate text-[14px] font-semibold tracking-[-0.02em]">
                {formatAccountMeterValue(meter, t)}
              </div>
              {progress !== undefined ? (
                <div className="tray-progress-track mt-1.5 h-[3px]">
                  <div className="tray-progress-fill" style={{ width: `${progress}%` }} />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  }

  if (variant === "ring" || variant === "arc") {
    return (
      <div className={meters.length > 1 ? "grid grid-cols-2 divide-x divide-[var(--tray-hairline)]" : undefined}>
        {meters.map((meter, index) => (
          <AccountMeterGauge
            className={meters.length === 1 ? "" : index === 0 ? "pr-2.5" : "pl-2.5"}
            key={meter.id}
            meter={meter}
            variant={variant}
          />
        ))}
      </div>
    );
  }

  // Default CodexBar-style linear quota rows with Pace Marker + burn-down ETA.
  return (
    <div className="space-y-2.5">
      {meters.map((meter) => {
        const progress = meterProgress(meter) ?? meterValidityProgress(meter);
        const pace = calculateMeterPace(meter);
        const paceText = pace
          ? pace.tone === "fast"
            ? (pace.etaLabel ? `${t("Burning fast")} · ${t("Est. run-out")} ~${pace.etaLabel}` : t("Burning fast"))
            : pace.tone === "plenty"
              ? t("Plenty")
              : t("On pace")
          : undefined;
        const paceColor = pace?.tone === "fast"
          ? "var(--tray-amber)"
          : pace?.tone === "plenty"
            ? "var(--tray-teal)"
            : "var(--tray-text-muted)";

        return (
          <div className="min-w-0" key={meter.id}>
            <div className="flex min-w-0 items-baseline justify-between gap-2">
              <span className="tray-text-secondary min-w-0 truncate text-[10.5px]">
                {formatAccountMeterTitle(meter, t)}
              </span>
              <span className="tray-num tray-text shrink-0 text-[12.5px] font-semibold tracking-[-0.015em]">
                {formatAccountMeterValue(meter, t)}
              </span>
            </div>
            {progress !== undefined ? (
              <div className="relative mt-1.5">
                <div className="tray-progress-track h-1.5">
                  <div className="tray-progress-fill" style={{ width: `${progress}%` }} />
                </div>
                {pace ? (
                  <span
                    aria-hidden="true"
                    className="tray-pace-marker"
                    style={{ left: `${pace.idealRemainingPercent}%` }}
                  />
                ) : null}
              </div>
            ) : null}
            {paceText ? (
              <div className="mt-1 flex min-w-0 items-center justify-between gap-2 text-[9.5px] font-medium leading-none">
                <span className="tray-num truncate" style={{ color: paceColor }}>
                  {paceText}
                </span>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function AccountMeterGauge({
  className = "",
  meter,
  variant
}: {
  className?: string;
  meter: ProviderAccountMeter;
  variant: "arc" | "ring";
}) {
  const t = useTrayText();
  const ratio = meterRemainingRatio(meter);
  const color = "var(--quota-color, var(--tray-brand))";
  const valueText = formatAccountMeterValue(meter, t);

  return (
    <div className={`flex min-w-0 items-center gap-2.5 ${className}`}>
      {ratio !== undefined ? (
        <div className="h-[42px] w-[42px] shrink-0">
          <RadialMetric color={color} label={valueText} showCenter={false} value={ratio} variant={variant} />
        </div>
      ) : null}
      <div className="min-w-0">
        <div className="tray-text-secondary truncate text-[10.5px]">{formatAccountMeterTitle(meter, t)}</div>
        <div className="tray-num tray-text mt-0.5 truncate text-[13px] font-semibold tracking-[-0.02em]">
          {valueText}
        </div>
      </div>
    </div>
  );
}
