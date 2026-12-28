type NumberFormats = Partial<Record<"integer" | "decimal" | "compact", Intl.NumberFormat>>;

// Only retain formats used by the app. Callers can still pass arbitrary Intl locale lists.
const defaultFormats: NumberFormats = {};
const englishFormats: NumberFormats = {};
const chineseFormats: NumberFormats = {};
const usdFormats: Partial<Record<0 | 2, Intl.NumberFormat>> = {};

export function formatCompactNumber(value: number, locale?: Intl.LocalesArgument): string {
  const formats: NumberFormats = locale === undefined ? defaultFormats
    : locale === "en-US" ? englishFormats
    : locale === "zh-CN" ? chineseFormats
    : {};
  const kind = value >= 10000 ? "compact" : value >= 1000 ? "decimal" : "integer";
  const formatter = formats[kind] ??= new Intl.NumberFormat(locale, {
    maximumFractionDigits: value >= 1000 ? 1 : 0,
    notation: kind === "compact" ? "compact" : "standard"
  });
  return formatter.format(value);
}

export function formatUsdCost(value: number | undefined): string {
  const normalized = Number.isFinite(value) && value && value > 0 ? value : 0;
  if (normalized === 0) {
    return "$0.00";
  }
  if (normalized < 0.01) {
    return `$${normalized.toFixed(6)}`;
  }
  const digits = normalized >= 100 ? 0 : 2;
  const formatter = usdFormats[digits] ??= new Intl.NumberFormat(undefined, {
    currency: "USD",
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
    style: "currency"
  });
  return formatter.format(normalized);
}
