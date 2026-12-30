import type { PluginPageText, PluginPageValue } from "./app";

export type PluginPageLayout = "dashboard" | "data-table" | "card-grid" | "settings" | "master-detail";
export type PluginPageTone = "secondary" | "success" | "warning" | "danger" | "outline";
export type PluginPageIcon = "activity" | "chart" | "database" | "layers" | "panel" | "route" | "settings" | "users" | "clock" | "refresh" | "copy" | "plus" | "trash" | "list" | "filter" | "info" | "save" | "search";
export type PluginPageBadge = { label: PluginPageText; tone?: PluginPageTone };
export type PluginPageCommand = {
  id: string;
  label: PluginPageText;
  icon?: PluginPageIcon;
  tooltip?: PluginPageText;
  variant?: "default" | "outline" | "ghost" | "secondary" | "destructive";
  disabled?: boolean;
  opensDialog?: boolean;
  confirm?: PluginPageText;
};
export type PluginPageAction = PluginPageCommand & (
  | { type?: "command" }
  | { type: "copy"; value: PluginPageText }
  | { type: "dialog" | "drawer" | "popover"; blocks: PluginPageBlock[] }
);
export type PluginPageColumn = {
  key: string;
  label: PluginPageText;
  options?: { value: string; label: PluginPageText }[];
  type?: "text" | "code" | "number" | "progress" | "percent" | "badge" | "time" | "duration";
  sortable?: boolean;
  copyable?: boolean;
  tone?: PluginPageTone;
};
export type PluginPageRow = Record<string, PluginPageValue>;
export type PluginPageTable = {
  type: "table";
  title: PluginPageText;
  columns: PluginPageColumn[];
  rows: PluginPageRow[];
  empty?: PluginPageText;
  search?: boolean;
  placeholder?: PluginPageText;
  sort?: { key: string; direction: "asc" | "desc" };
  pageSize?: number;
  rowActions?: PluginPageCommand[];
  footer?: PluginPageText;
};
export type PluginPageFieldValue = string | number | boolean;
export type PluginPageField = {
  key: string;
  label: PluginPageText;
  description?: PluginPageText;
  placeholder?: PluginPageText;
  disabled?: boolean;
  required?: boolean;
} & (
  | { type: "input" | "textarea" | "search" | "date"; value?: string }
  | { type: "number" | "slider"; value?: number; min?: number; max?: number; step?: number }
  | { type: "select" | "segmented" | "radio"; value?: string; options: { value: string; label: PluginPageText }[] }
  | { type: "checkbox" | "switch"; value?: boolean }
);
export type PluginPageSection = { id: string; title: PluginPageText; description?: PluginPageText; blocks: PluginPageBlock[] };
export type PluginPageMetric = { label: PluginPageText; value: PluginPageValue; sub?: PluginPageText; format?: "number" | "percent" | "duration" };
export type PluginPageBlock =
  | { type: "text" | "label" | "heading"; text: PluginPageText; tooltip?: PluginPageText }
  | { type: "code" | "json"; value: string; copyable?: boolean }
  | { type: "badge"; label: PluginPageText; tone?: PluginPageTone }
  | { type: "divider" | "loading" }
  | { type: "alert"; text: PluginPageText; variant?: "info" | "warning" | "error" }
  | { type: "empty"; title: PluginPageText; description?: PluginPageText; icon?: PluginPageIcon }
  | { type: "progress"; label: PluginPageText; value: number }
  | { type: "metrics"; items: PluginPageMetric[] }
  | { type: "chart"; title: PluginPageText; kind: "bar" | "line" | "donut"; items: { label: PluginPageText; value: number }[] }
  | { type: "list"; items: { label: PluginPageText; value: PluginPageValue; badge?: PluginPageBadge }[] }
  | { type: "button"; action: PluginPageAction }
  | { type: "actions"; items: PluginPageAction[] }
  | { type: "card"; title: PluginPageText; icon?: PluginPageIcon; description?: PluginPageText; blocks: PluginPageBlock[] }
  | { type: "grid" | "stack"; blocks: PluginPageBlock[] }
  | { type: "tabs" | "master-detail"; items: PluginPageSection[] }
  | { type: "form"; title?: PluginPageText; fields: PluginPageField[]; submit: PluginPageCommand }
  | PluginPageTable;

export type PluginPageEvent = {
  pageId: string;
  actionId: string;
  values: Record<string, PluginPageFieldValue>;
  row?: PluginPageRow;
};
export type PluginPageActionRequest = {
  pluginId: string;
  pageId: string;
  actionId: string;
  values?: Record<string, PluginPageFieldValue>;
  rowIndex?: number;
  row?: PluginPageRow;
};
export type PluginPageHandler = (event: PluginPageEvent) => void | Promise<void>;
