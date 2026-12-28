import type { ProviderAccountMeter, ProviderAccountSnapshot } from "./app";

const defaultOrder = ["rate", "tokens", "balance"] as const;
export type TrayTextItem = typeof defaultOrder[number];

export type TrayTextConfig = {
  order: TrayTextItem[];
  showTokens: boolean;
  style: "standard" | "compact";
  balance?: { provider: string; credentialId?: string; meterId: string };
};

export function normalizeTrayText(value: unknown, legacyRate = false): TrayTextConfig {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const order = new Set<TrayTextItem>();
  if (Array.isArray(raw.order)) {
    for (const item of raw.order) {
      if (defaultOrder.includes(item)) order.add(item);
    }
  }
  // Keep hidden items in place and append any missing items from older configs.
  for (const item of defaultOrder) order.add(item);
  const text: TrayTextConfig = {
    order: [...order],
    showTokens: typeof raw.showTokens === "boolean" ? raw.showTokens : !legacyRate,
    style: raw.style === "compact" ? "compact" : "standard"
  };
  if (raw.balance && typeof raw.balance === "object") {
    const { provider, credentialId, meterId } = raw.balance as Record<string, unknown>;
    if (typeof provider === "string" && provider.trim() && typeof meterId === "string" && meterId.trim()) {
      text.balance = { provider: provider.trim(), meterId: meterId.trim() };
      if (typeof credentialId === "string" && credentialId.trim()) text.balance.credentialId = credentialId.trim();
    }
  }
  return text;
}

export function trayBalanceMeter(accounts: ProviderAccountSnapshot[], target: TrayTextConfig["balance"]) {
  if (!target) return;
  return accounts.find(account => account.provider === target.provider && account.credentialId === target.credentialId)
    ?.meters.find(meter => meter.id === target.meterId);
}

export function remainingBalance(meter: ProviderAccountMeter) {
  if (meter.remaining !== undefined) return meter.remaining;
  if (meter.used === undefined) return;
  if (meter.limit !== undefined) return meter.limit - meter.used;
  if (meter.unit === "%") return 100 - meter.used;
}

const shortNumber = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const normalNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const amount = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

function balanceText(meter: ProviderAccountMeter | undefined, compact: boolean) {
  const value = meter && remainingBalance(meter);
  if (!meter || value === undefined || !Number.isFinite(value)) return "—";
  const number = compact && Math.abs(value) >= 1000 ? shortNumber.format(value) : amount.format(value);
  switch (meter.unit.trim().toUpperCase()) {
    case "USD": return "$" + number;
    case "CNY": return "¥" + number;
    case "%": return number + "%";
    default: return [number, meter.unit.trim()].filter(Boolean).join(" ");
  }
}

export function formatTrayText(config: TrayTextConfig, tokens: number | undefined, rate: number | undefined, meter?: ProviderAccountMeter) {
  const compact = config.style === "compact";
  const parts: Partial<Record<TrayTextItem, string>> = {};
  if (rate !== undefined) {
    const speed = Math.max(0, rate);
    parts.rate = (speed < 10 ? decimal : normalNumber).format(speed) + (compact ? "t/s" : " tok/s");
  }
  if (config.showTokens) {
    const total = Math.max(0, tokens ?? 0);
    const count = tokens === undefined ? "—" : (compact || total >= 10000 ? shortNumber : normalNumber).format(total);
    parts.tokens = count + (compact ? "t" : " tokens");
  }
  if (config.balance) parts.balance = balanceText(meter, compact);
  return config.order.map(item => parts[item]).filter(Boolean).join(compact ? " " : " · ");
}
