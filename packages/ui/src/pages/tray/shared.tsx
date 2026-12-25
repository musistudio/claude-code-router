import { defaultTrayWidgetVariant, trayWidgetsFromModules } from "@ccr/core/contracts/app";
import { trayWidgetVariantOptions } from "./variant-options";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { LoaderCircle, Power, RefreshCw } from "lucide-react";
import appLogoUrl from "@/assets/logo.png";
import codexLogoUrl from "@/assets/agent-logos/codex.svg";
import trayCyanIconUrl from "@/assets/tray-cyan.png";
import trayOrangeIconUrl from "@/assets/tray-orange.png";
import trayVioletIconUrl from "@/assets/tray-violet.png";
import { DEFAULT_TRAY_COMPONENT_VARIANTS, DEFAULT_TRAY_WIDGETS, DEFAULT_TRAY_WINDOW_MODULES, TRAY_SINGLETON_WIDGET_TYPES, TRAY_TOP_WIDGET_TYPES, TRAY_WINDOW_MODULE_IDS } from "@ccr/core/contracts/app";
import { formatLocalizedErrorMessage } from "@ccr/core/contracts/i18n";
import { findProviderPreset, findProviderPresetByBaseUrl, providerPresets } from "@ccr/core/providers/presets";
import { providerPresetIconUrls } from "../home/shared/options";
import type {
  AppConfig,
  GatewayProviderConfig,
  ProviderAccountMeter,
  ProviderAccountSnapshot,
  TrayBalanceProgressConfig,
  TrayComponentVariants,
  TrayWidgetConfig,
  TrayWidgetType,
  TrayWidgetVariant,
  TrayWindowModuleId,
  UsageComparisonRow,
  UsageStatsFilter,
  UsageStatsRange,
  UsageStatsSnapshot,
  UsageTotals
} from "@ccr/core/contracts/app";

export { defaultTrayWidgetVariant, trayWidgetsFromModules, trayWidgetVariantOptions };

export  {
  createContext, useCallback, useContext, useEffect, useMemo, useState, createRoot,
  LoaderCircle, Power, RefreshCw, appLogoUrl, trayCyanIconUrl, trayOrangeIconUrl, trayVioletIconUrl, DEFAULT_TRAY_COMPONENT_VARIANTS, DEFAULT_TRAY_WIDGETS, DEFAULT_TRAY_WINDOW_MODULES, TRAY_SINGLETON_WIDGET_TYPES, TRAY_TOP_WIDGET_TYPES, TRAY_WINDOW_MODULE_IDS
};
export type {
  ReactNode, AppConfig, ProviderAccountMeter, ProviderAccountSnapshot, TrayBalanceProgressConfig, TrayComponentVariants, TrayWidgetConfig, TrayWidgetType, TrayWidgetVariant, TrayWindowModuleId, UsageComparisonRow,
  UsageStatsFilter, UsageStatsRange, UsageStatsSnapshot, UsageTotals
};

export type SnapshotMap = Record<UsageStatsRange, UsageStatsSnapshot>;

export type SourceTab = {
  id: string;
  iconUrl?: string;
  label: string;
  provider?: string;
};

export type AppLanguagePreference = "system" | "en" | "zh";
export type ResolvedLanguage = "en" | "zh";

export const languagePreferenceStorageKey = "ccr.ui.language";

export const trayText: Record<ResolvedLanguage, Record<string, string>> = {
  en: {},
  zh: {
    "24h": "24 小时",
    "7d": "7 天",
    "30d": "30 天",
    "active stream": "个活跃流",
    "active streams": "个活跃流",
    "All": "全部",
    "All routes": "全部路由",
    "accounts selected": "个账户已选择",
    "Account": "账户",
    "Accounts": "账户",
    "All providers": "全部供应商",
    "Activity": "活跃度",
    "Avg / day": "日均",
    "Avg / week": "周均",
    "Avg latency": "平均延迟",
    "Balance": "余额",
    "Burning fast": "消耗偏快",
    "Cache": "缓存",
    "Cache tokens": "缓存令牌",
    "Cash balance": "现金余额",
    "Charge balance": "充值余额",
    "Circular metrics": "环形指标",
    "Client": "客户端",
    "Cost": "成本",
    "Cost / 1K": "每千次成本",
    "Credit balance": "信用余额",
    "Current balance": "当前余额",
    "5h quota": "5 小时额度",
    "Errors": "错误",
    "Est. run-out": "预计耗尽",
    "F": "五",
    "Failure rate": "失败率",
    "Granted balance": "赠送余额",
    "Health Pulse": "健康度",
    "Idle": "待机",
    "Input": "输入",
    "Individual limit": "个人额度",
    "Latency × Cost": "延迟 × 成本",
    "Less": "少",
    "Lifetime tokens": "累计 Token",
    "Live Stream": "实时速率",
    "Longest streak": "最长连续",
    "M": "一",
    "Manual resets": "重置卡",
    "Max": "峰值",
    "Model": "模型",
    "Model Performance": "模型性能",
    "Monthly budget": "月度预算",
    "Model Share": "模型占比",
    "More": "多",
    "No account data configured": "未配置账户数据",
    "No model yet": "暂无模型",
    "No requests yet": "暂无请求数据",
    "No route data yet": "暂无路由数据",
    "No tray modules enabled": "未启用 Tray 模块",
    "No usage captured yet": "暂无用量记录",
    "On pace": "节奏平稳",
    "Other": "其他",
    "Output": "输出",
    "Overview": "概览",
    "Open CCR": "打开 CCR",
    "Peak": "峰值",
    "Peak daily tokens": "日峰值 Token",
    "Plenty": "节奏充裕",
    "Daily quota": "日额度",
    "Monthly quota": "月额度",
    "Primary quota": "主额度",
    "Provider": "供应商",
    "Quit": "退出",
    "Refresh": "刷新",
    "Request Heatmap": "请求热力",
    "Requests": "请求",
    "Reset": "重置",
    "Route Flow": "路由流向",
    "Secondary quota": "副额度",
    "Subscription": "订阅",
    "Success": "成功",
    "Success rate": "成功率",
    "Syncing usage...": "正在同步用量...",
    "Today": "今天",
    "Today req": "今日请求",
    "Today tokens": "今日令牌",
    "Token Flow": "Token 趋势",
    "Token Mix": "Token 构成",
    "Tokens": "Token",
    "Total": "总计",
    "Total tokens": "总令牌",
    "Topped-up balance": "充值余额",
    "Total credits": "总额度",
    "Total usage": "总用量",
    "Unavailable": "不可用",
    "Updated just now": "刚刚更新",
    "Uptime": "可用率",
    "Voucher balance": "代金券余额",
    "Weekly quota": "周额度",
    "W": "三",
    "Usage Detail": "用量详情",
    "Usage Overview": "用量概览",
    "Usage chart": "用量图表",
    "critical": "严重",
    "day": "天",
    "days": "天",
    "error": "错误",
    "expired": "已过期",
    "expires in": "剩余",
    "hours": "小时",
    "minutes": "分钟",
    "ok": "正常",
    "requests": "请求",
    "resets": "张",
    "soon": "即将",
    "tokens": "Token",
    "unsupported": "不支持",
    "warning": "警告"
  }
};

export const TrayI18nContext = createContext<(value: string) => string>((value) => value);

export function useTrayText() {
  return useContext(TrayI18nContext);
}

export function applyTrayThemePreference(theme: AppConfig["theme"] | undefined): void {
  const root = document.documentElement;
  if (theme === "light" || theme === "dark") {
    root.dataset.theme = theme;
    return;
  }
  root.removeAttribute("data-theme");
}

export function useTrayThemePreference(): void {
  useEffect(() => window.ccr?.onThemePreferenceChanged?.(applyTrayThemePreference), []);
}

export function useTrayErrorText() {
  const language = useResolvedTrayLanguage();
  return useMemo(() => (error: unknown) => formatLocalizedErrorMessage(language, error), [language]);
}

export const ranges: UsageStatsRange[] = ["today", "24h", "7d", "30d"];

export const trayMascotIconUrls: Record<"cyan" | "orange" | "violet", string> = {
  cyan: trayCyanIconUrl,
  orange: trayOrangeIconUrl,
  violet: trayVioletIconUrl
};

export const emptyTotals: UsageTotals = {
  avgDurationMs: 0,
  cacheRatio: 0,
  cacheTokens: 0,
  costUsd: 0,
  errorCount: 0,
  inputTokens: 0,
  outputTokens: 0,
  requestCount: 0,
  successRate: 0,
  totalTokens: 0
};

export const emptySnapshots: SnapshotMap = {
  today: createEmptySnapshot("today"),
  "24h": createEmptySnapshot("24h"),
  "7d": createEmptySnapshot("7d"),
  "30d": createEmptySnapshot("30d")
};

export function TrayI18nProvider({ children }: { children: ReactNode }) {
  const language = useResolvedTrayLanguage();
  const translate = useMemo(() => {
    const copy = trayText[language];
    return (value: string) => copy[value] ?? value;
  }, [language]);

  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
  }, [language]);

  return <TrayI18nContext.Provider value={translate}>{children}</TrayI18nContext.Provider>;
}

export function useResolvedTrayLanguage(): ResolvedLanguage {
  const [languagePreference, setLanguagePreference] = useState<AppLanguagePreference>(() => readLanguagePreference());
  const [systemLanguage, setSystemLanguage] = useState<ResolvedLanguage>(() => detectSystemLanguage());

  useEffect(() => {
    const updateSystemLanguage = () => setSystemLanguage(detectSystemLanguage());
    const updateLanguagePreference = () => setLanguagePreference(readLanguagePreference());
    window.addEventListener("languagechange", updateSystemLanguage);
    window.addEventListener("storage", updateLanguagePreference);
    return () => {
      window.removeEventListener("languagechange", updateSystemLanguage);
      window.removeEventListener("storage", updateLanguagePreference);
    };
  }, []);

  return languagePreference === "system" ? systemLanguage : languagePreference;
}

export function createSourceTabs(rows: UsageComparisonRow[], configuredProviders: GatewayProviderConfig[]): SourceTab[] {
  const providers = new Map<string, { iconUrl?: string; index: number; score: number }>();
  configuredProviders.forEach((provider, index) => {
    const name = provider.name.trim();
    if (!name) {
      return;
    }
    providers.set(name, {
      iconUrl: resolveTrayProviderIcon(provider),
      index,
      score: 0
    });
  });

  for (const row of rows) {
    const provider = row.provider?.trim();
    if (!provider) {
      continue;
    }
    const current = providers.get(provider) ?? {
      iconUrl: resolveTrayProviderIcon({ models: [], name: provider }),
      index: providers.size,
      score: 0
    };
    providers.set(provider, {
      iconUrl: current.iconUrl,
      index: current.index,
      score: current.score + row.totalTokens + row.requestCount
    });
  }

  const providerTabs = Array.from(providers.entries())
    .sort((a, b) => b[1].score - a[1].score || a[1].index - b[1].index)
    .slice(0, 7)
    .map(([provider, metadata]) => ({
      id: `provider:${provider}`,
      iconUrl: metadata.iconUrl,
      label: formatProviderName(provider),
      provider
    }));

  return [
    {
      id: "all",
      label: "All"
    },
    ...providerTabs
  ];
}

export function resolveTrayProviderIcon(provider: GatewayProviderConfig): string | undefined {
  const explicitIcon = provider.icon?.trim();
  if (explicitIcon) {
    return explicitIcon;
  }

  const name = provider.name.trim();
  const normalizedName = normalizeProviderIdentity(name);
  const baseUrl = providerBaseUrl(provider);
  if (normalizedName.includes("codex") || baseUrl.toLowerCase().includes("/codex")) {
    return codexLogoUrl;
  }

  const preset = findProviderPreset(provider.id)
    ?? (baseUrl ? findProviderPresetByBaseUrl(baseUrl) : undefined)
    ?? providerPresets.find((candidate) => providerNameMatchesPreset(normalizedName, candidate.name, candidate.aliases));
  if (preset) {
    return providerPresetIconUrls[preset.id];
  }

  if (normalizedName.includes("智谱")) {
    const presetId = normalizedName.includes("通用") || normalizedName.includes("general")
      ? "zhipu-cn-general"
      : "zhipu-cn-coding";
    return providerPresetIconUrls[presetId];
  }

  return undefined;
}

function normalizeProviderIdentity(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

function providerNameMatchesPreset(normalizedName: string, presetName: string, aliases: string[] = []): boolean {
  if (!normalizedName) {
    return false;
  }
  const identities = [presetName, ...aliases]
    .map(normalizeProviderIdentity)
    .filter((identity) => identity.length >= 4)
    .sort((a, b) => b.length - a.length);
  return identities.some((identity) => normalizedName === identity || normalizedName.startsWith(`${identity} `));
}

function providerBaseUrl(provider: GatewayProviderConfig): string {
  return provider.baseUrl?.trim()
    || provider.baseurl?.trim()
    || provider.api_base_url?.trim()
    || "";
}

export function normalizeTrayWindowModules(value: AppConfig["trayWindowModules"] | undefined): TrayWindowModuleId[] {
  if (!Array.isArray(value)) {
    return DEFAULT_TRAY_WINDOW_MODULES;
  }
  const allowed = new Set<string>(TRAY_WINDOW_MODULE_IDS);
  const result: TrayWindowModuleId[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!allowed.has(item) || seen.has(item)) {
      continue;
    }
    seen.add(item);
    result.push(item);
  }
  return result;
}

export function normalizeTrayComponentVariants(value: unknown): TrayComponentVariants {
  const record = isObjectRecord(value) ? value : {};
  return {
    account: normalizeEnumValue(record.account, ["bar", "compact", "ring", "arc", "stacked"], DEFAULT_TRAY_COMPONENT_VARIANTS.account),
    modelShare: normalizeEnumValue(record.modelShare, ["bars", "list", "donut", "pie"], DEFAULT_TRAY_COMPONENT_VARIANTS.modelShare),
    rings: normalizeEnumValue(record.rings, ["rings", "arcs", "gauges"], DEFAULT_TRAY_COMPONENT_VARIANTS.rings),
    stats: normalizeEnumValue(record.stats, ["cards", "compact", "pills"], DEFAULT_TRAY_COMPONENT_VARIANTS.stats),
    tokenFlow: normalizeEnumValue(record.tokenFlow, ["line", "area", "bar", "sparkline"], DEFAULT_TRAY_COMPONENT_VARIANTS.tokenFlow),
    tokenMix: normalizeEnumValue(record.tokenMix, ["bars", "stacked", "donut", "pie"], DEFAULT_TRAY_COMPONENT_VARIANTS.tokenMix)
  };
}

export function normalizeTrayWidgets(value: unknown, fallbackModules?: unknown, fallbackVariants?: unknown): TrayWidgetConfig[] {
  if (!Array.isArray(value)) {
    if (Array.isArray(fallbackModules)) {
      return orderTrayWidgetsForLayout(dedupeTraySingletonWidgets(trayWidgetsFromModules(normalizeTrayWindowModules(fallbackModules as AppConfig["trayWindowModules"]), normalizeTrayComponentVariants(fallbackVariants))));
    }
    return DEFAULT_TRAY_WIDGETS.map((widget) => ({ ...widget }));
  }
  return orderTrayWidgetsForLayout(dedupeTraySingletonWidgets(value
    .map(normalizeTrayWidget)
    .filter((widget): widget is TrayWidgetConfig => Boolean(widget))));
}

export function normalizeTrayWidget(value: unknown): TrayWidgetConfig | undefined {
  if (!isObjectRecord(value)) {
    return undefined;
  }
  const type = normalizeTrayWidgetType(value.type);
  if (!type) {
    return undefined;
  }
  const variant = normalizeTrayWidgetVariant(type, value.variant);
  const accountProviders = type === "account" ? normalizeTrayWidgetAccountProviders(value) : [];
  return {
    ...(accountProviders.length === 1 ? { accountProvider: accountProviders[0] } : {}),
    ...(accountProviders.length > 0 ? { accountProviders } : {}),
    id: typeof value.id === "string" && value.id.trim() ? value.id.trim() : trayWidgetId(type),
    type,
    ...(variant ? { variant } : {})
  };
}

export function normalizeTrayWidgetAccountProviders(value: Record<string, unknown>): string[] {
  const accountProvider = stringValue(value.accountProvider);
  return uniqueTrayStrings([
    ...trayStringListValue(value.accountProviders),
    ...(accountProvider ? [accountProvider] : [])
  ]);
}

export function normalizeTrayWidgetType(value: unknown): TrayWidgetType | undefined {
  return typeof value === "string" && [
    "account",
    "activity",
    "header",
    "health-pulse",
    "live-rate",
    "model-performance",
    "model-share",
    "request-heatmap",
    "rings",
    "route-flow",
    "source-tabs",
    "stats",
    "token-flow",
    "token-mix"
  ].includes(value)
    ? value as TrayWidgetType
    : undefined;
}

export function normalizeTrayWidgetVariant(type: TrayWidgetType, value: unknown): TrayWidgetVariant | undefined {
  const variants = trayWidgetVariantOptions(type).map((option) => option.value);
  return typeof value === "string" && (variants as readonly string[]).includes(value)
    ? value as TrayWidgetVariant
    : defaultTrayWidgetVariant(type);
}

export function trayWidgetId(type: TrayWidgetType): string {
  return type;
}

export function isTraySingletonWidgetType(type: TrayWidgetType): boolean {
  return (TRAY_SINGLETON_WIDGET_TYPES as readonly string[]).includes(type);
}

export function isTrayPinnedTopWidgetType(type: TrayWidgetType): boolean {
  return (TRAY_TOP_WIDGET_TYPES as readonly string[]).includes(type);
}

export function orderTrayWidgetsForLayout(widgets: TrayWidgetConfig[]): TrayWidgetConfig[] {
  return [
    ...widgets.filter((widget) => isTrayPinnedTopWidgetType(widget.type)),
    ...widgets.filter((widget) => !isTrayPinnedTopWidgetType(widget.type))
  ];
}

function dedupeTraySingletonWidgets(widgets: TrayWidgetConfig[]): TrayWidgetConfig[] {
  const seenSingletons = new Set<TrayWidgetType>();
  return widgets.filter((widget) => {
    if (!isTraySingletonWidgetType(widget.type)) {
      return true;
    }
    if (seenSingletons.has(widget.type)) {
      return false;
    }
    seenSingletons.add(widget.type);
    return true;
  });
}

export function normalizeEnumValue<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? value as T : fallback;
}

export function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function trayStringListValue(value: unknown): string[] {
  if (Array.isArray(value)) {
    return uniqueTrayStrings(value.map((item) => stringValue(item)).filter((item): item is string => Boolean(item)));
  }
  if (typeof value === "string") {
    return uniqueTrayStrings(value.split(/\r?\n|,/g).map((item) => item.trim()).filter(Boolean));
  }
  return [];
}

function uniqueTrayStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const item = value.trim();
    if (!item || seen.has(item)) {
      continue;
    }
    seen.add(item);
    result.push(item);
  }
  return result;
}

export function normalizeTrayIconPreference(value: AppConfig["trayIcon"] | undefined): AppConfig["trayIcon"] {
  return value === "violet" || value === "orange" || value === "cyan" || value === "progress" || value === "random"
    ? value
    : "random";
}

export function isTrayMascotIconPreference(value: AppConfig["trayIcon"]): value is "cyan" | "orange" | "violet" {
  return value === "cyan" || value === "orange" || value === "violet";
}

export function createEmptySnapshot(range: UsageStatsRange): UsageStatsSnapshot {
  return {
    clientModels: [],
    generatedAt: new Date().toISOString(),
    models: [],
    providerModels: [],
    range,
    recentRequests: [],
    series: createEmptySeries(range),
    totals: { ...emptyTotals }
  };
}

export function createEmptySeries(range: UsageStatsRange): UsageStatsSnapshot["series"] {
  const now = new Date();
  const count = range === "today" ? now.getHours() + 1 : range === "24h" ? 24 : range === "7d" ? 7 : 30;
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now);
    if (range === "today") {
      date.setHours(index, 0, 0, 0);
    } else if (range === "24h") {
      date.setHours(now.getHours() - (count - 1 - index), 0, 0, 0);
    } else {
      date.setDate(now.getDate() - (count - 1 - index));
      date.setHours(0, 0, 0, 0);
    }
    return {
      ...emptyTotals,
      bucket: date.toISOString(),
      label: range === "today" || range === "24h" ? `${String(date.getHours()).padStart(2, "0")}:00` : `${date.getMonth() + 1}/${date.getDate()}`
    };
  });
}

export function buildChartGeometry(
  series: UsageStatsSnapshot["series"],
  readValue: (point: UsageStatsSnapshot["series"][number]) => number,
  maxValue?: number
): { areaPath: string; bars: Array<{ height: number; width: number; x: number; y: number }>; linePath: string } {
  if (series.length === 0) {
    return { areaPath: "", bars: [], linePath: "" };
  }

  const left = 0;
  const right = 260;
  const top = 8;
  const bottom = 62;
  const max = Math.max(maxValue ?? 0, ...series.map((point) => readValue(point)), 1);
  const barStep = series.length <= 1 ? right - left : (right - left) / series.length;
  const barWidth = Math.max(3, Math.min(16, barStep * 0.58));
  const points = series.map((point, index) => {
    const x = series.length <= 1 ? (left + right) / 2 : left + (index / (series.length - 1)) * (right - left);
    const y = bottom - (Math.max(0, readValue(point)) / max) * (bottom - top);
    return { x, y };
  });
  const linePath = buildSmoothLinePath(points, { bottom, left, right, top });
  const areaPath = linePath ? `${linePath} L ${right.toFixed(2)} ${bottom.toFixed(2)} L ${left.toFixed(2)} ${bottom.toFixed(2)} Z` : "";
  const bars = series.map((point, index) => {
    const value = Math.max(0, readValue(point));
    const height = Math.max(value > 0 ? 3 : 1, (value / max) * (bottom - top));
    const x = left + index * barStep + (barStep - barWidth) / 2;
    return {
      height,
      width: barWidth,
      x,
      y: bottom - height
    };
  });

  return { areaPath, bars, linePath };
}

export function buildSmoothLinePath(
  points: Array<{ x: number; y: number }>,
  bounds: { bottom: number; left: number; right: number; top: number }
): string {
  return buildSmoothCurve(points, bounds).path;
}

export function buildSmoothCurve(
  points: Array<{ x: number; y: number }>,
  bounds: { bottom: number; left: number; right: number; top: number }
) {
  const controls: Array<[number, number]> = [];
  // Control points divide each time interval into thirds, so x is linear in t.
  function sample(index: number) {
    if (points.length < 2) return points[0] ?? { x: 0, y: 0 };
    const i = clampNumber(Math.floor(index), 0, points.length - 2);
    const t = clampNumber(index - i, 0, 1);
    const u = 1 - t;
    const [a, b] = controls[i];
    return {
      x: points[i].x * u + points[i + 1].x * t,
      y: u ** 3 * points[i].y + 3 * u * t * (u * a + t * b) + t ** 3 * points[i + 1].y
    };
  }
  if (points.length === 0) return { path: "", sample };

  // Fritsch-Carlson monotone cubic interpolation: silky curves without peak clipping or sub-zero overshoot.
  const n = points.length;
  const dx = new Array<number>(n - 1);
  const slopes = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i += 1) {
    dx[i] = points[i + 1].x - points[i].x;
    slopes[i] = dx[i] !== 0 ? (points[i + 1].y - points[i].y) / dx[i] : 0;
  }

  const tangents = new Array<number>(n);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];
  for (let i = 1; i < n - 1; i += 1) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (2 * slopes[i - 1] * slopes[i]) / (slopes[i - 1] + slopes[i]);
    }
  }

  for (let i = 0; i < n - 1; i += 1) {
    if (slopes[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      continue;
    }
    const alpha = tangents[i] / slopes[i];
    const beta = tangents[i + 1] / slopes[i];
    const hypot = Math.hypot(alpha, beta);
    if (hypot > 3) {
      const scale = 3 / hypot;
      tangents[i] = scale * alpha * slopes[i];
      tangents[i + 1] = scale * beta * slopes[i];
    }
  }

  const commands = [`M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`];
  for (let i = 0; i < n - 1; i += 1) {
    const step = dx[i] / 3;
    const cp1x = clampNumber(points[i].x + step, bounds.left, bounds.right);
    const cp1y = clampNumber(points[i].y + tangents[i] * step, bounds.top, bounds.bottom);
    const cp2x = clampNumber(points[i + 1].x - step, bounds.left, bounds.right);
    const cp2y = clampNumber(points[i + 1].y - tangents[i + 1] * step, bounds.top, bounds.bottom);
    controls.push([cp1y, cp2y]);
    commands.push(
      `C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)} ${cp2x.toFixed(2)} ${cp2y.toFixed(2)} ${points[i + 1].x.toFixed(2)} ${points[i + 1].y.toFixed(2)}`
    );
  }

  return { path: commands.join(" "), sample };
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function formatProviderName(provider: string): string {
  return provider
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .replace(/\bApi\b/g, "API")
    .replace(/\bOpenai\b/g, "OpenAI")
    .slice(0, 18);
}

export function formatUpdated(value: string, translate: (value: string) => string): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) {
    return translate("Updated just now");
  }
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 60) {
    return translate("Updated just now");
  }
  if (seconds < 3600) {
    if (translate("Updated just now") !== "Updated just now") {
      return `${Math.round(seconds / 60)} 分钟前更新`;
    }
    return `Updated ${Math.round(seconds / 60)}m ago`;
  }
  if (translate("Updated just now") !== "Updated just now") {
    return `${Math.round(seconds / 3600)} 小时前更新`;
  }
  return `Updated ${Math.round(seconds / 3600)}h ago`;
}

export function rangeLabel(range: UsageStatsRange, translate: (value: string) => string): string {
  if (range === "today") {
    return translate("Today");
  }
  return translate(range);
}

export function formatCompactNumber(value: number): string {
  return new Intl.NumberFormat(undefined, {
    maximumFractionDigits: value >= 1000 ? 1 : 0,
    notation: value >= 10000 ? "compact" : "standard"
  }).format(value);
}

export function formatUsdCost(value: number | undefined): string {
  const normalized = Number.isFinite(value) && value && value > 0 ? value : 0;
  if (normalized === 0) {
    return "$0.00";
  }
  if (normalized < 0.01) {
    return `$${normalized.toFixed(6)}`;
  }
  return new Intl.NumberFormat(undefined, {
    currency: "USD",
    maximumFractionDigits: normalized >= 100 ? 0 : 2,
    minimumFractionDigits: normalized >= 100 ? 0 : 2,
    style: "currency"
  }).format(normalized);
}

export function formatPercent(value: number): string {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

export function formatDuration(value: number): string {
  const milliseconds = Math.max(0, Number.isFinite(value) ? value : 0);
  if (milliseconds < 1000) {
    return `${Math.round(milliseconds)}ms`;
  }
  const seconds = milliseconds / 1000;
  return `${seconds >= 10 ? Math.round(seconds).toString() : seconds.toFixed(1)}s`;
}

export function compareAccountSnapshots(a: ProviderAccountSnapshot, b: ProviderAccountSnapshot): number {
  return (
    accountStatusRank(b.status) - accountStatusRank(a.status) ||
    a.provider.localeCompare(b.provider) ||
    accountSnapshotCredentialLabel(a).localeCompare(accountSnapshotCredentialLabel(b))
  );
}

export function accountSnapshotLabel(snapshot: ProviderAccountSnapshot): string {
  const credential = accountSnapshotCredentialLabel(snapshot);
  return credential ? `${snapshot.provider} / ${credential}` : snapshot.provider;
}

export function accountSnapshotKey(snapshot: ProviderAccountSnapshot): string {
  return snapshot.credentialId ? `${snapshot.provider}::${snapshot.credentialId}` : snapshot.provider;
}

export function accountSnapshotCredentialLabel(snapshot: ProviderAccountSnapshot): string {
  return snapshot.credentialLabel?.trim() || snapshot.credentialId?.trim() || "";
}

export function accountStatusRank(status: ProviderAccountSnapshot["status"]): number {
  if (status === "error") {
    return 4;
  }
  if (status === "critical") {
    return 3;
  }
  if (status === "warning") {
    return 2;
  }
  if (status === "ok") {
    return 1;
  }
  return 0;
}

export function accountMetersForDisplay(snapshot: ProviderAccountSnapshot, maxCount: number): ProviderAccountMeter[] {
  const subscription = snapshot.meters.filter(meter => meter.kind !== "balance");
  const manualResetMeter = subscription.find(isAccountManualResetMeter);
  const quotas = subscription.filter(meter => !isAccountManualResetMeter(meter) && meterRemainingRatio(meter) !== undefined);
  const week = quotas.find(meter => inferQuotaWindowDurationMs(meter) === 168 * 3_600_000);
  const session = quotas.find(meter => inferQuotaWindowDurationMs(meter) === 5 * 3_600_000);
  if (week && session) {
    const pair = [
      week.label === "Secondary quota" ? { ...week, label: "Weekly quota" } : week,
      session.label === "Primary quota" ? { ...session, label: "5h quota" } : session
    ];
    return manualResetMeter ? [...pair, manualResetMeter] : pair;
  }
  const meters = (maxCount === 3 && subscription.length ? subscription : snapshot.meters).slice(0, maxCount);
  if (!manualResetMeter || meters.includes(manualResetMeter) || meters.length < maxCount) {
    return meters;
  }
  return [...meters.slice(0, Math.max(0, maxCount - 1)), manualResetMeter];
}

export function isAccountManualResetMeter(meter: ProviderAccountMeter): boolean {
  const text = `${meter.id} ${meter.label} ${meter.window ?? ""}`.toLowerCase();
  return meter.unit === "resets" || text.includes("manual_reset") || text.includes("manual reset") || text.includes("manual-reset");
}

export function meterRemainingRatio(meter: ProviderAccountMeter): number | undefined {
  if (meter.kind === "balance" || isAccountManualResetMeter(meter)) return undefined;
  const limit = meter.limit ?? (meter.unit.trim() === "%" ? 100 : undefined);
  if (limit === undefined || !Number.isFinite(limit) || limit <= 0) return undefined;
  const remaining = meter.remaining ?? (meter.used === undefined ? undefined : limit - meter.used);
  if (remaining === undefined || !Number.isFinite(remaining)) return undefined;
  return Math.max(0, Math.min(1, remaining / limit));
}

export function meterProgress(meter: ProviderAccountMeter): number | undefined {
  const ratio = meterRemainingRatio(meter);
  return ratio === undefined ? undefined : Math.round(ratio * 1000) / 10;
}

export function meterValidityProgress(meter: ProviderAccountMeter, now = Date.now()): number | undefined {
  if (isAccountManualResetMeter(meter)) return undefined;
  const detail = currentMeterDetail(meter, now);
  const effectiveAt = meterDetailTimestamp(detail?.effectiveAt);
  const expiresAt = meterDetailTimestamp(detail?.expiresAt);
  if (effectiveAt === undefined || expiresAt === undefined || expiresAt <= effectiveAt || now < effectiveAt || now >= expiresAt) {
    return undefined;
  }
  const ratio = (expiresAt - now) / (expiresAt - effectiveAt);
  return Math.max(3, Math.round(Math.max(0, Math.min(1, ratio)) * 100));
}

function currentMeterDetail(meter: ProviderAccountMeter, now = Date.now()): NonNullable<ProviderAccountMeter["details"]>[number] | undefined {
  return (meter.details ?? [])
    .filter((detail) => {
      const effectiveAt = meterDetailTimestamp(detail.effectiveAt);
      const expiresAt = meterDetailTimestamp(detail.expiresAt);
      return effectiveAt !== undefined && expiresAt !== undefined && effectiveAt <= now && now < expiresAt;
    })
    .sort((a, b) => (meterDetailTimestamp(a.expiresAt) ?? Number.MAX_SAFE_INTEGER) - (meterDetailTimestamp(b.expiresAt) ?? Number.MAX_SAFE_INTEGER))[0];
}

function meterDetailTimestamp(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

export function translateAccountMeterLabel(label: string, translate: (value: string) => string): string {
  return translate(label);
}

export function remainingResetCount(meter: ProviderAccountMeter): number | undefined {
  const count = meter.remaining ?? (meter.limit !== undefined && meter.used !== undefined
    ? meter.limit - meter.used : undefined);
  return count === undefined || !Number.isFinite(count) ? undefined : Math.max(0, Math.floor(count));
}

export function formatAccountMeterValue(meter: ProviderAccountMeter, translate: (value: string) => string): string {
  if (isAccountManualResetMeter(meter)) {
    const count = remainingResetCount(meter);
    return count === undefined ? "—" : `${formatMeterNumber(count)} ${translate("resets")}`;
  }
  if (meter.kind === "tokens" && meter.limit === undefined && meter.used !== undefined) {
    return formatCompactNumber(meter.used);
  }
  if (meter.kind !== "balance") {
    const percent = meterProgress(meter);
    return percent === undefined ? "—" : `${percent}%`;
  }
  const value = meter.remaining ?? meter.used ?? meter.limit;
  if (value === undefined) return "—";
  const unit = meter.unit.trim();
  const normalizedUnit = unit.toUpperCase();
  if (normalizedUnit === "USD") {
    return `$${formatMeterNumber(value)}`;
  }
  if (normalizedUnit === "CNY") {
    return `¥${formatMeterNumber(value)}`;
  }
  if (normalizedUnit === "EUR") {
    return `€${formatMeterNumber(value)}`;
  }
  if (unit === "%") {
    return `${formatMeterNumber(value)}%`;
  }
  if (unit === "hours") {
    return `${formatMeterNumber(value)}h`;
  }
  if (unit === "minutes") {
    return `${formatMeterNumber(value)}m`;
  }
  if (meter.kind === "balance") {
    return `${formatMeterNumber(value)} ${translate(unit)}`;
  }
  return `${formatCompactNumber(value)} ${translate(unit)}`;
}

export function formatMeterNumber(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 }).format(value);
}

export function formatAccountReset(value: string, translate: (value: string) => string = (item) => item): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) {
    return value;
  }
  const minutes = Math.round((timestamp - Date.now()) / 60000);
  if (minutes <= 0) {
    return translate("expired");
  }
  const prefix = translate("expires in");
  if (minutes < 60) {
    return `${prefix} ${minutes}m`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 48) {
    return `${prefix} ${hours}h`;
  }
  return `${prefix} ${Math.round(hours / 24)}d`;
}

export type MeterPaceSummary = {
  etaLabel?: string;
  idealRemainingPercent: number;
  tone: "fast" | "plenty" | "steady";
};

export function calculateMeterPace(meter: ProviderAccountMeter, now = Date.now()): MeterPaceSummary | undefined {
  const remainingRatio = meterRemainingRatio(meter);
  if (remainingRatio === undefined || !meter.resetAt) {
    return undefined;
  }
  const resetAtMs = new Date(meter.resetAt).getTime();
  if (!Number.isFinite(resetAtMs) || resetAtMs <= now) {
    return undefined;
  }

  const detail = currentMeterDetail(meter, now);
  const effectiveAtMs = meterDetailTimestamp(detail?.effectiveAt);
  const windowDurationMs = effectiveAtMs !== undefined && resetAtMs > effectiveAtMs
    ? resetAtMs - effectiveAtMs
    : inferQuotaWindowDurationMs(meter);
  if (!windowDurationMs || windowDurationMs <= 0) {
    return undefined;
  }

  const remainingWindowMs = resetAtMs - now;
  const elapsedMs = windowDurationMs - remainingWindowMs;
  if (elapsedMs <= 0 || remainingWindowMs >= windowDurationMs) {
    return undefined;
  }

  const elapsedRatio = clampNumber(elapsedMs / windowDurationMs, 0.02, 0.98);
  const idealRemainingRatio = clampNumber(1 - elapsedRatio, 0.02, 0.98);
  const idealRemainingPercent = Math.round(idealRemainingRatio * 100);
  const delta = remainingRatio - idealRemainingRatio;

  if (delta <= -0.08) {
    const usedRatio = Math.max(0.001, 1 - remainingRatio);
    const etaMs = elapsedMs * (remainingRatio / usedRatio);
    const etaLabel = etaMs > 0 && etaMs < remainingWindowMs
      ? formatCompactEta(etaMs)
      : undefined;
    return { etaLabel, idealRemainingPercent, tone: "fast" };
  }
  if (delta >= 0.08) {
    return { idealRemainingPercent, tone: "plenty" };
  }
  return { idealRemainingPercent, tone: "steady" };
}

export function inferQuotaWindowDurationMs(meter: ProviderAccountMeter): number | undefined {
  switch (meter.window) {
    case "5h": return 5 * 3_600_000;
    case "daily": return 86_400_000;
    case "weekly": return 7 * 86_400_000;
    case "monthly": return 30 * 86_400_000;
  }
  const text = `${meter.id} ${meter.label} ${meter.window ?? ""}`.toLowerCase();
  const hoursMatch = /\b(\d+)\s*h\b/.exec(text);
  if (hoursMatch) {
    const hours = Number(hoursMatch[1]);
    if (hours > 0 && hours <= 720) return hours * 3_600_000;
  }
  const daysMatch = /\b(\d+)\s*d\b/.exec(text);
  if (daysMatch) {
    const days = Number(daysMatch[1]);
    if (days > 0 && days <= 90) return days * 86_400_000;
  }
  if (text.includes("week")) {
    return 7 * 86_400_000;
  }
  if (text.includes("monthly") || text.includes("month")) {
    return 30 * 86_400_000;
  }
  if (text.includes("daily") || text.includes("day")) {
    return 24 * 3_600_000;
  }
  if (text.includes("session")) {
    return 5 * 3_600_000;
  }
  return undefined;
}

function formatCompactEta(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 48) {
    return `${hours}h`;
  }
  return `${Math.round(hours / 24)}d`;
}

export function formatAccountMeterTitle(meter: ProviderAccountMeter, translate: (value: string) => string): string {
  const label = translateAccountMeterLabel(meter.label, translate);
  return meter.resetAt ? `${label} (${formatAccountReset(meter.resetAt, translate)})` : label;
}

export const TRAY_CHART_PALETTE = [
  "var(--tray-blue)",
  "var(--tray-violet)",
  "var(--tray-teal)",
  "var(--tray-amber)",
  "var(--tray-rose)",
  "var(--tray-slate)"
] as const;

export function accountStatusClass(status: ProviderAccountSnapshot["status"]): string {
  if (status === "critical" || status === "error") {
    return "bg-[color-mix(in_srgb,var(--tray-rose)_14%,transparent)] text-[var(--tray-status-error)]";
  }
  if (status === "warning") {
    return "bg-[color-mix(in_srgb,var(--tray-amber)_15%,transparent)] text-[var(--tray-status-warning)]";
  }
  if (status === "ok") {
    return "bg-[color-mix(in_srgb,var(--tray-teal)_15%,transparent)] text-[var(--tray-status-ok)]";
  }
  return "bg-[var(--tray-inset-bg)] text-[var(--tray-text-secondary)]";
}

export function readLanguagePreference(): AppLanguagePreference {
  try {
    return normalizeLanguagePreference(window.localStorage.getItem(languagePreferenceStorageKey));
  } catch {
    return "system";
  }
}

export function normalizeLanguagePreference(value: unknown): AppLanguagePreference {
  return value === "en" || value === "zh" || value === "system" ? value : "system";
}

export function detectSystemLanguage(): ResolvedLanguage {
  const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
  return languages.some((language) => language.toLowerCase().startsWith("zh")) ? "zh" : "en";
}
