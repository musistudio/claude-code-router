import type { CodexGatewayStatus } from "@miwu/core/agents/codex/app-gateway-status";
import type { AppConfig, ProfileConfig, ProviderAccountMeter, ProviderAccountSnapshot } from "@miwu/core/contracts/app";
import type { CodexRemoteLimit } from "@miwu/core/contracts/codex-remote";
import { buildCodexModelCatalogIds } from "@miwu/core/agents/codex/model-catalog";
import { profileAllowedModels } from "@miwu/core/profiles/model-allowlist";
import { resolveUsageModelAttribution } from "@miwu/core/usage/model-attribution";

export type CodexAppUsage = {
  enabled?: boolean;
  error?: boolean;
  model: string;
  models: string[];
  provider?: string;
  snapshots: ProviderAccountSnapshot[];
};

/** Only the selected provider is queried. Never send provider configuration or credentials to the page. */
export async function readCodexAppUsage(
  config: AppConfig,
  profile: ProfileConfig,
  selectedModel: string | undefined,
  readSnapshots: (provider: string) => Promise<ProviderAccountSnapshot[]>
): Promise<CodexAppUsage> {
  const models = buildCodexModelCatalogIds(config, profile.model, { allowedModels: profileAllowedModels(profile) });
  const model = selectedModel?.trim() || profile.model;
  const enabled = config.profile.enabled !== false && profile.enabled;
  const provider = enabled && models.includes(model) ? resolveUsageModelAttribution(config, model).provider : undefined;
  const snapshots = provider ? await readSnapshots(provider) : [];
  return {
    enabled, model, models, provider,
    snapshots: snapshots.map(({ provider, credentialLabel, meters, source, status, updatedAt }) => ({
      provider, credentialLabel, meters, source, status, updatedAt
    }))
  };
}

export function codexUsageMeterMath() {
  function remaining(meter: ProviderAccountMeter): number | undefined {
    if (Number.isFinite(meter.remaining)) return meter.remaining;
    if (Number.isFinite(meter.limit) && Number.isFinite(meter.used)) return meter.limit! - meter.used!;
    return undefined;
  }
  function percent(meter: ProviderAccountMeter): number | undefined {
    const left = remaining(meter);
    const limit = meter.limit ?? (meter.unit === "%" ? 100 : undefined);
    return left !== undefined && limit !== undefined && Number.isFinite(limit) && limit > 0
      ? Math.max(0, Math.min(100, left / limit * 100)) : undefined;
  }
  function primary(snapshots: ProviderAccountSnapshot[]): ProviderAccountMeter | undefined {
    // Keep credential balances separate; they are not necessarily additive.
    const meters = snapshots.flatMap(snapshot => snapshot.meters);
    return meters.find(meter => meter.kind === "balance" && remaining(meter) !== undefined)
      ?? meters.find(meter => remaining(meter) !== undefined);
  }
  return { remaining, percent, primary };
}

export type CodexNativeUsageData = {
  ambient_usage: {
    default: {
      profile_subtext: string;
      source: { kind: "included" | "credits"; heading: string };
      menu: { rows: Array<{ label: string; value: { text: string; tone: "neutral" | "warning" }; hover?: { text: string } }>; actions: never[] };
    };
  };
  rate_limit: {
    allowed: true;
    limit_reached: false;
    primary_window: CodexNativeUsageWindow | null;
    secondary_window: CodexNativeUsageWindow | null;
  };
  credits: { has_credits: boolean; unlimited: false; balance: string } | null;
};

type CodexNativeUsageWindow = {
  used_percent: number;
  limit_window_seconds: number;
  reset_at: number | null;
  reset_after_seconds: number | null;
};

function codexQuotaWindows(meters: ProviderAccountMeter[]) {
  const math = codexUsageMeterMath();
  const quota = meters.filter(meter => meter.kind !== "balance" && math.percent(meter) !== undefined);
  const seconds = (meter: ProviderAccountMeter): number | undefined => {
    const windows: Record<string, number> = { "5h": 18_000, daily: 86_400, weekly: 604_800, monthly: 2_592_000 };
    return meter.window ? windows[meter.window] : undefined;
  };
  const windowFor = (meter: ProviderAccountMeter | undefined): CodexNativeUsageWindow | null => {
    if (!meter || seconds(meter) === undefined) return null;
    const reset = meter.resetAt ? Date.parse(meter.resetAt) : NaN;
    const resetAt = Number.isFinite(reset) ? Math.floor(reset / 1000) : null;
    return {
      used_percent: 100 - math.percent(meter)!, limit_window_seconds: seconds(meter)!,
      reset_at: resetAt, reset_after_seconds: resetAt === null ? null : Math.max(0, resetAt - Math.floor(Date.now() / 1000))
    };
  };
  // Preserve the real window duration: a daily allowance must not be called weekly.
  const firstWindow = quota.find(meter => seconds(meter) === 18_000) ?? quota.find(meter => seconds(meter) !== undefined && seconds(meter) !== 604_800);
  const weekly = quota.find(meter => seconds(meter) === 604_800);
  // The native single-ring presentation expects a lone weekly window in primary_window.
  const primary = firstWindow ?? weekly;
  const secondary = firstWindow ? weekly : undefined;
  return { quota, primary: windowFor(primary), secondary: windowFor(secondary) };
}

/** Backend-driven presentation consumed by the official AmbientUsageRailMenu. */
export function codexNativeUsageData(usage: CodexAppUsage): CodexNativeUsageData {
  const math = codexUsageMeterMath();
  const rows: CodexNativeUsageData["ambient_usage"]["default"]["menu"]["rows"] = [];
  const number = (value: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
  const amount = (value: number, unit: string) => unit === "USD" || unit === "CNY"
    ? new Intl.NumberFormat(undefined, { style: "currency", currency: unit, maximumFractionDigits: 2 }).format(value)
    : `${number(value)}${unit === "%" ? "%" : unit ? ` ${unit}` : ""}`;
  const date = (value: string, full = false) => Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat("zh-CN", full
      ? { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }
      : { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value)) : value;
  const row = (label: string, text: string, warning = false, hover?: string) => {
    rows.push({ label, value: { text, tone: warning ? "warning" : "neutral" }, ...(hover ? { hover: { text: hover } } : {}) });
  };
  const meters = usage.snapshots.flatMap(snapshot => snapshot.meters);
  const balance = meters.find(meter => meter.kind === "balance" && math.remaining(meter) !== undefined);
  const { quota, primary, secondary } = codexQuotaWindows(meters);
  const periods: Record<string, string> = { "5h": "5小时", daily: "每日", weekly: "每周", monthly: "每月" };
  let visibleMeters = 0;
  let statusShown = false;
  for (const snapshot of usage.snapshots) {
    if (snapshot.credentialLabel) row("账户", snapshot.credentialLabel);
    for (const meter of snapshot.meters) {
      const remaining = math.remaining(meter);
      if (remaining === undefined && meter.used === undefined && meter.limit === undefined) continue;
      visibleMeters++;
      const period = meter.window && periods[meter.window];
      const label = meter.kind === "quota" && period ? `${period}额度` : meter.label;
      const detail = [meter.used !== undefined ? `已用 ${amount(meter.used, meter.unit)}` : "", meter.limit !== undefined ? `总额 ${amount(meter.limit, meter.unit)}` : "", meter.resetAt ? `重置时间：${date(meter.resetAt, true)}` : ""].filter(Boolean).join("；");
      row(label, remaining === undefined ? "暂无数据" : `剩余 ${amount(remaining, meter.unit)}`, remaining !== undefined && remaining <= 0, detail || undefined);
      if (meter.resetAt) row(period ? `${period}重置` : "重置", date(meter.resetAt), false, date(meter.resetAt, true));
      for (const entry of meter.details ?? []) {
        if (entry.label || entry.description) row(entry.label || "详情", entry.description || "");
        if (entry.expiresAt) row("到期时间", date(entry.expiresAt));
      }
    }
    if (snapshot.status === "error") { row("查询状态", "查询失败，稍后自动重试", true); statusShown = true; }
    if (snapshot.status === "unsupported") { row("查询状态", "供应商未提供额度数据"); statusShown = true; }
    if (snapshot.status === "warning" || snapshot.status === "critical") { row("查询状态", "可用额度不足或部分数据暂不可用", true); statusShown = true; }
  }
  if (!visibleMeters && !statusShown) row("额度", usage.error ? "查询失败，稍后自动重试" : "暂无额度数据", Boolean(usage.error));
  const updatedAt = usage.snapshots.map(snapshot => snapshot.updatedAt).filter(value => Number.isFinite(Date.parse(value))).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  if (updatedAt) row("更新", date(updatedAt), false, date(updatedAt, true));
  const shortModel = usage.model.slice(usage.model.indexOf("/") + 1);
  row("模型", shortModel.length > 24 ? `${shortModel.slice(0, 23)}…` : shortModel, false, usage.model);
  const first = math.primary(usage.snapshots);
  const remaining = first && math.remaining(first);
  const left = balance && math.remaining(balance);
  return {
    ambient_usage: {
      default: {
        profile_subtext: first && remaining !== undefined ? `剩余 ${amount(remaining, first.unit)}` : "暂无额度数据",
        source: { kind: quota.length ? "included" : balance ? "credits" : "included", heading: `额度来源：${usage.provider || "未识别供应商"}` },
        menu: { rows, actions: [] }
      }
    },
    // This readout does not impose OpenAI subscription limits on MIWU's routed model.
    rate_limit: { allowed: true, limit_reached: false, primary_window: primary, secondary_window: secondary },
    credits: left === undefined ? null : { has_credits: left > 0, unlimited: false, balance: String(left) }
  };
}

type CodexUsageRows = CodexNativeUsageData["ambient_usage"]["default"]["menu"]["rows"];

/** Only the desktop account API gets remote windows and gateway details. */
export function codexAccountUsageData(provider: CodexNativeUsageData, remote: CodexRemoteLimit[], gateway: CodexGatewayStatus | null, zh = true): CodexNativeUsageData {
  function remoteWindows() {
    const account = remote.find(limit => (limit.id ?? limit.name).toLowerCase() === "codex");
    function windowFor(item?: CodexRemoteLimit["windows"][number]): CodexNativeUsageWindow | null {
      if (!item?.minutes) return null;
      return { used_percent: item.usedPercent, limit_window_seconds: item.minutes * 60,
        reset_at: item.resetsAt ?? null, reset_after_seconds: item.resetsAt ? Math.max(0, item.resetsAt - Math.floor(Date.now() / 1000)) : null };
    }
    const primary = windowFor(account?.windows[0]);
    return primary ? { primary_window: primary, secondary_window: windowFor(account?.windows[1]) } : undefined;
  }

  if (!remote.length && !gateway) return provider;

  const title = zh ? "远端 Codex" : "Remote Codex";
  const rows: CodexUsageRows = [];
  for (const limit of remote) {
    const prefix = title + " · " + (limit.name.toLowerCase() === "codex" ? "" : limit.name + " · ");
    for (const item of limit.windows) {
      const m = item.minutes;
      const label = !m ? (zh ? "额度" : "Limit") : m % 1440 === 0 ? m / 1440 + (zh ? " 天" : "d")
        : m % 60 === 0 ? m / 60 + (zh ? " 小时" : "h") : m + (zh ? " 分钟" : "m");
      const left = Math.round(Math.max(0, 100 - item.usedPercent) * 10) / 10;
      rows.push({ label: prefix + label, value: {
        text: zh ? "剩余 " + left + "%" : left + "% remaining", tone: left === 0 ? "warning" : "neutral"
      }, hover: item.resetsAt ? { text: (zh ? "重置 " : "Resets ") + new Date(item.resetsAt * 1000).toLocaleString() } : undefined });
    }
    if (limit.unlimited || limit.balance != null) rows.push({
      label: prefix + (zh ? "信用余额" : "Credits"),
      value: { text: limit.unlimited ? (zh ? "无限制" : "Unlimited") : limit.balance!, tone: "neutral" }
    });
  }
  if (gateway) {
    const unknown = zh ? "未知" : "Unknown";
    const available = (value: boolean | null) => value === null ? unknown :
      value ? (zh ? "可用" : "Available") : (zh ? "不可用" : "Unavailable");
    const toggle = (value: boolean | null) => value === null ? unknown :
      value ? (zh ? "已开启" : "On") : (zh ? "已关闭" : "Off");
    const add = (name: string, text: string, hover?: string) => rows.push({
      label: title + " · " + name, value: { text, tone: "neutral" }, hover: hover ? { text: hover } : undefined
    });
    add(zh ? "主 Dot" : "Primary Dot", available(gateway.primaryDotAvailable));
    add(zh ? "Skydive 功能开关" : "Skydive feature flag", toggle(gateway.enabled),
      zh ? "来自网关。独立窗口会另外检查 ChatGPT 登录状态。" :
        "Reported by the gateway. The separate window checks ChatGPT sign-in independently.");
    add(zh ? "Skydive 节日活动" : "Skydive holiday promo", toggle(gateway.holidayPromoEnabled));
    const quota = gateway.dedicatedQuota;
    add(zh ? "Skydive 独立额度" : "Skydive quota", quota
      ? quota.limitReached ? (zh ? "已达上限" : "Limit reached") : available(quota.allowed)
      : gateway.usageAvailable ? (zh ? "未提供" : "Not reported") : unknown);
    for (const item of [quota?.primaryWindow, quota?.secondaryWindow]) {
      if (!item) continue;
      const hours = item.limitWindowSeconds / 3600;
      const duration = Number.isInteger(hours) ? hours + (zh ? " 小时" : "h") : item.limitWindowSeconds + "s";
      const left = Math.max(0, 100 - item.usedPercent);
      add("Skydive · " + duration, zh ? "剩余 " + left + "%" : left + "% remaining",
        (zh ? "重置 " : "Resets ") + new Date(item.resetAt * 1000).toLocaleString());
    }
  }
  // The overview reads the two primary windows directly. Leave spending,
  // provider credits, account identity and model eligibility with the host.
  const entry = provider.ambient_usage.default;
  return { ...provider,
    rate_limit: { ...provider.rate_limit, ...remoteWindows() },
    ambient_usage: { default: { ...entry, menu: { ...entry.menu, rows: [...entry.menu.rows, ...rows] } } }
  };
}

/** App-server v2 has integer percentages, decimal strings and absolute reset times. */
export function codexProviderRateLimits(usage: CodexAppUsage) {
  if (!usage.provider || usage.enabled === false || usage.error || usage.snapshots.length !== 1) return;
  const [snapshot] = usage.snapshots;
  if (snapshot.status === "error" || snapshot.status === "unsupported") return;
  const math = codexUsageMeterMath();
  const windows = codexQuotaWindows(snapshot.meters);
  const window = (value: CodexNativeUsageWindow | null) => value && ({
    usedPercent: Math.round(value.used_percent),
    windowDurationMins: value.limit_window_seconds / 60,
    resetsAt: value.reset_at
  });
  const primary = window(windows.primary);
  const secondary = window(windows.secondary);
  const dollars = snapshot.meters.filter(meter => meter.unit === "USD");
  const balance = dollars.find(meter => meter.kind === "balance" && math.remaining(meter) !== undefined);
  const left = balance && math.remaining(balance);
  const credits = left === undefined ? null : { hasCredits: left > 0, unlimited: false, balance: String(left) };
  // Never derive a spend cap or reset date from a balance alone. A wrong
  // spendControlReached flag can disable the composer's send button.
  let individualLimit = null;
  let spendControlReached = null;
  for (const meter of dollars) {
    if (meter.kind === "balance" || (meter.source ?? snapshot.source) === "local-estimate") continue;
    const { limit } = meter;
    const remaining = math.remaining(meter);
    const reset = Date.parse(meter.resetAt ?? "");
    if (!limit || !Number.isFinite(limit) || limit <= 0 || remaining === undefined || !Number.isFinite(reset) || reset <= Date.now()) continue;
    const used = meter.used ?? Number((limit - remaining).toPrecision(15));
    if (!Number.isFinite(used) || used < 0) continue;
    individualLimit = {
      unit: "usd", limit: String(limit), used: String(used),
      remainingPercent: Math.round(math.percent(meter)!), resetsAt: Math.floor(reset / 1000)
    };
    spendControlReached = remaining <= 0 && used >= limit;
    break;
  }
  if (!primary && !secondary && !credits && !individualLimit) return;
  const rateLimits = {
    limitId: usage.provider, limitName: usage.provider, primary, secondary, credits, individualLimit, spendControlReached,
    normalModelSlug: null, planType: null, rateLimitReachedType: null
  };
  return {
    accountId: null, ordinaryUsageAllowed: null, rateLimits, rateLimitsByLimitId: { [usage.provider]: rateLimits },
    rateLimitResetCredits: null, rateLimitUpsell: null
  };
}
