import { createContext, useContext, type ReactNode } from "react";
import { Activity, ChartColumn, Clock, Copy, Database, Filter, Info, Layers3, List, PanelsTopLeft,
  Plus, RefreshCw, Route, Save, Search, Settings, Trash2, Users } from "lucide-react";
import type { PluginPageText } from "@miwu/core/contracts/app";
import type { PluginPageActionRequest, PluginPageBlock } from "@miwu/core/contracts/plugin-page";
import { useResolvedAppLanguage, type ResolvedLanguage } from "../shared/index";

export const pageIcons = { activity: Activity, chart: ChartColumn, database: Database, layers: Layers3,
  panel: PanelsTopLeft, route: Route, settings: Settings, users: Users, clock: Clock, refresh: RefreshCw,
  copy: Copy, plus: Plus, trash: Trash2, list: List, filter: Filter, info: Info, save: Save, search: Search };

export const pageText = (value: PluginPageText, language: ResolvedLanguage) =>
  typeof value === "string" ? value : value[language];

export type InvokePageAction = (event: Omit<PluginPageActionRequest, "pluginId" | "pageId">) => void | Promise<void>;
export const PageContext = createContext<{
  invoke?: InvokePageAction;
  render: (blocks: PluginPageBlock[]) => ReactNode;
}>({ render: () => null });

export function usePageKit() {
  const language = useResolvedAppLanguage();
  const zh = language === "zh";
  const locale = zh ? "zh-CN" : "en-US";
  return {
    ...useContext(PageContext),
    t: (text: PluginPageText) => pageText(text, language),
    tr: (cn: string, en: string) => zh ? cn : en,
    format(value: string | number, format?: string) {
      if (typeof value !== "number") return value;
      if (format === "time") return new Date(value).toLocaleString(locale);
      const n = value.toLocaleString(locale, {maximumFractionDigits: 3});
      return format === "percent" || format === "progress" ? n + "%" : format === "duration" ? n + " ms" : n;
    }
  };
}
