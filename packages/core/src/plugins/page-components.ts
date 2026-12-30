import type { GatewayPluginPage, PluginPageText, PluginPageValue } from "../contracts/app";
import type { PluginPageAction, PluginPageActionRequest, PluginPageBlock, PluginPageCommand, PluginPageEvent,
  PluginPageField, PluginPageFieldValue, PluginPageRow, PluginPageTable } from "../contracts/plugin-page";

export function invalid(field: string): never { throw Error("Invalid plugin page " + field); }
export function record(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("object");
  return value as Record<string, unknown>;
}
export function string(value: unknown, max = 80) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value))
    invalid("text");
  return value.trim();
}
export function text(value: unknown, max = 80): PluginPageText {
  if (typeof value === "string") return string(value, max);
  const languages = record(value);
  return { en: string(languages.en, max), zh: string(languages.zh, max) };
}
export function cell(value: unknown): PluginPageValue {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.length <= 512) return value;
  invalid("cell");
}
export function list<T>(value: unknown, max: number, parse: (item: unknown) => T) {
  if (!Array.isArray(value) || value.length > max) invalid("list");
  return Array.from(value, parse);
}

export const validId = /^[a-zA-Z0-9_][a-zA-Z0-9._-]{0,79}$/;
function key(value: unknown) {
  if (typeof value !== "string" || !validId.test(value) || Object.hasOwn(Object.prototype, value) || value === "prototype") invalid("key");
  return value;
}
function unique<T>(items: T[], by: (v: T) => string) {
  if (!items.length || new Set(items.map(by)).size !== items.length) invalid("missing or duplicate keys");
  return items;
}
type Reader<T> = (value: unknown) => T;
function optional<T>(parse: Reader<T>) { return (value: unknown) => value === undefined ? undefined : parse(value); }
function oneOf<const T extends string>(...choices: T[]) {
  return (value: unknown) => {
    if (typeof value !== "string" || !choices.includes(value as T)) invalid(choices.join("/"));
    return value as T;
  };
}
function shape<T extends Record<string, Reader<unknown>>>(fields: T) {
  return (value: unknown) => {
    const source = record(value);
    const result: Record<string, unknown> = {};
    for (const [name, parse] of Object.entries(fields)) {
      const field = parse(source[name]);
      if (field !== undefined) result[name] = field;
    }
    return result as { [K in keyof T]: ReturnType<T[K]> };
  };
}
const array = <T>(limit: number, read: Reader<T>) => (v: unknown) => list(v, limit, read);
const number = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : invalid("number");
const bool = (v: unknown) => typeof v === "boolean" ? v : invalid("boolean");
const plain = (v: unknown) => typeof v === "string" && v.length <= 4096 ? v : invalid("string");
const label = (v: unknown) => text(v);
const description = (v: unknown) => text(v, 512);
const tone = optional(oneOf("success","secondary","danger","warning","outline"));
const badge = shape({label, tone});
const icon = optional(oneOf("activity","chart","database","layers","panel","route","settings","users","clock",
  "refresh","copy","plus","trash","list","filter","info","save","search"));
const fieldBase = shape({ key, label, description: optional(description), placeholder: optional(label),
  disabled: optional(bool), required: optional(bool) });
const readOptions = (value: unknown) => unique(list(value, 64, shape({ value: plain, label })), o => o.value);

function field(value: unknown): PluginPageField {
  const common = fieldBase(value);
  const input = record(value);
  const { type } = input;
  switch (type) {
    case "switch": case "checkbox": return { ...common, type, value: optional(bool)(input.value) };
    case "input": case "textarea": case "search": case "date": return { ...common, type, value: optional(plain)(input.value) };
    case "number": case "slider": {
      const range = shape({ min: optional(number), max: optional(number), step: optional(number), value: optional(number) })(input);
      if ((range.step ?? 1) <= 0 || (range.min ?? -Infinity) > (range.max ?? Infinity) ||
        (type === "slider" && (range.min ?? 0) >= (range.max ?? 100))) invalid("range");
      return { ...common, type, ...range };
    }
    case "select": case "radio": case "segmented": {
      const options = readOptions(input.options);
      if (input.value !== undefined && !options.some(o => o.value === input.value)) invalid("option");
      return { ...common, type, options, value: optional(plain)(input.value) };
    }
    default: invalid("field type");
  }
}

const column = shape({ key, label, type: optional(oneOf("text","code","number","progress","percent","badge","time","duration")),
  copyable: optional(bool), sortable: optional(bool), options: optional(readOptions), tone });
const command = shape({ id: key, label, icon, disabled: optional(bool), opensDialog: optional(bool), tooltip: optional(description),
  variant: optional(oneOf("default","outline","ghost","secondary","destructive")), confirm: optional(description) });

function table(value: unknown): PluginPageTable {
  const input = record(value);
  const columns = unique(list(input.columns, 10, column), c => c.key);
  const rows = list(input.rows, 200, entry => {
    const row = record(entry);
    return Object.fromEntries(columns.map(c => [c.key, cell(row[c.key])]));
  });
  const props = shape({ title: label, empty: optional(description), placeholder: optional(label), search: optional(bool),
    pageSize: optional(number), sort: optional(shape({ key, direction: oneOf("asc","desc") })),
    rowActions: optional(array(4, command)), footer: optional(description) })(input);
  if (props.sort && !columns.some(c => c.key === props.sort!.key)) invalid("sort column");
  if (props.pageSize !== undefined && (!Number.isInteger(props.pageSize) || props.pageSize < 1 || props.pageSize > 200)) invalid("page size");
  return { type: "table", ...props, columns, rows };
}

// Only data selected by these readers reaches the UI. Bound the whole tree as well as each collection.
export function pageComponents(source: Record<string, unknown>) {
  let remaining = 96;
  function blocks(depth: number): Reader<PluginPageBlock[]> {
    return array(32, value => {
      if (depth > 6 || --remaining < 0) invalid("component limits");
      const input = record(value);
      const { type } = input;
      const children = blocks(depth + 1);
      switch (type) {
        case "text": case "heading": case "label":
          return { type, ...shape({ text: description, tooltip: optional(description) })(input) };
        case "code": case "json": {
          const data = plain(input.value);
          if (type === "json") { try { JSON.parse(data); } catch { invalid("JSON"); } }
          return { type, value: data, copyable: optional(bool)(input.copyable) };
        }
        case "badge": return { type, ...badge(input) };
        case "divider": case "loading": return { type };
        case "alert": return { type, ...shape({ text: description, variant: optional(oneOf("info","warning","error")) })(input) };
        case "empty": return { type, ...shape({ title: label, description: optional(description), icon })(input) };
        case "progress": return { type, ...shape({ label, value: number })(input) };
        case "metrics": return { type, items: list(input.items, 4, shape({ label, value: cell, sub: optional(description),
          format: optional(oneOf("number","percent","duration")) })) };
        case "chart": return { type, ...shape({ title: label, kind: oneOf("bar","line","donut"), items: array(100,shape({label,value:number})) })(input) };
        case "list": return { type, items: list(input.items, 100, shape({ label, value: cell, badge: optional(badge) })) };
        case "button": return { type, action: action(depth)(input.action) };
        case "actions": return { type, items: list(input.items, 8, action(depth)) };
        case "card": return { type, ...shape({ title: label, description: optional(description), icon, blocks: children })(input) };
        case "stack": case "grid": return { type, blocks: children(input.blocks) };
        case "tabs": case "master-detail": return { type, items: unique(list(input.items, 24,
          shape({ id: key, title: label, description: optional(description), blocks: children })), item => item.id) };
        case "form": return { type, title: optional(label)(input.title), fields: unique(list(input.fields, 32, field), f => f.key),
          submit: command(input.submit) };
        case "table": return table(input);
        default: invalid("component type");
      }
    });
  }
  function action(depth: number): Reader<PluginPageAction> {
    return value => {
      const input = record(value);
      const base = command(input);
      const { type } = input;
      switch (type) {
        case undefined: return base;
        case "command": return { ...base, type };
        case "copy": return { ...base, type, value: description(input.value) };
        case "dialog": case "drawer": case "popover":
          if (depth > 6) invalid("dialog depth");
          return { ...base, type, blocks: blocks(depth + 1)(input.blocks) };
        default: invalid("action type");
      }
    };
  }
  return shape({ icon, layout: optional(oneOf("dashboard","data-table","card-grid","settings","master-detail")),
    badge: optional(badge), footer: optional(description), actions: optional(array(8,action(0))), blocks: optional(blocks(0)) })(source);
}

type Binding = { command: PluginPageCommand; fields?: PluginPageField[]; rows?: PluginPageRow[] };
export function pageCommands(page: GatewayPluginPage) {
  const result = new Map<string, Binding>();
  function bind(command: PluginPageCommand, context: Omit<Binding, "command"> = {}) {
    if (result.has(command.id)) invalid("duplicate action id");
    result.set(command.id, { command, ...context });
  }
  function action(item: PluginPageAction) {
    if ("blocks" in item) walk(item.blocks);
    else if (!item.type || item.type === "command") bind(item);
  }
  function walk(blocks: PluginPageBlock[]) {
    for (const block of blocks) {
      switch (block.type) {
        case "button": action(block.action); break;
        case "actions": block.items.forEach(action); break;
        case "form": bind(block.submit, { fields: block.fields }); break;
        case "table": block.rowActions?.forEach(c => bind(c, { rows: block.rows })); break;
        case "master-detail": case "tabs": block.items.forEach(item => walk(item.blocks)); break;
        case "stack": case "grid": case "card": walk(block.blocks); break;
      }
    }
  }
  page.actions?.forEach(action);
  walk(page.blocks ?? []);
  return result;
}

export function fieldDefault(field: PluginPageField): PluginPageFieldValue {
  if (field.value !== undefined) return field.value;
  if ("options" in field) return field.options[0].value;
  if (field.type === "checkbox" || field.type === "switch") return false;
  if (field.type === "slider") return field.min ?? 0;
  return "";
}

export function pageEvent(page: GatewayPluginPage, request: PluginPageActionRequest): PluginPageEvent {
  const binding = pageCommands(page).get(key(request.actionId));
  if (!binding || binding.command.disabled) invalid("unavailable action");
  const input = record(request.values ?? {});
  const values: PluginPageEvent["values"] = {};
  const fields = binding.fields ?? [];
  for (const name of Object.keys(input)) if (!fields.some(f => f.key === name && !f.disabled)) invalid("unexpected field");
  for (const f of fields) {
    if (f.disabled) continue;
    const v = input[f.key];
    if (v === undefined || v === "") {
      if (f.required) invalid(f.key);
      if (v === "" && typeof fieldDefault(f) === "string" && (!("options" in f) || f.options.some(o => !o.value))) values[f.key] = "";
      continue;
    }
    if ("options" in f) {
      if (!f.options.some(o => o.value === v)) invalid(f.key);
    } else if (f.type === "number" || f.type === "slider") {
      const n = number(v);
      const min = f.min ?? (f.type === "slider" ? 0 : -Infinity);
      const max = f.max ?? (f.type === "slider" ? 100 : Infinity);
      const step = f.step ?? (f.type === "slider" ? 1 : undefined);
      const units = step && (n - (f.min ?? 0)) / step;
      if (n < min || n > max || (units && Math.abs(units - Math.round(units)) > 1e-7)) invalid(f.key);
    } else if (f.type === "checkbox" || f.type === "switch") {
      if (!bool(v) && f.required) invalid(f.key);
    } else {
      const value = plain(v);
      if (f.required && !value.trim()) invalid(f.key);
      if (f.type === "date" && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value)) invalid(f.key);
    }
    values[f.key] = v as PluginPageFieldValue;
  }
  const event: PluginPageEvent = { pageId: page.id, actionId: binding.command.id, values };
  if (binding.rows) {
    const i = request.rowIndex;
    if (i === undefined || !Number.isInteger(i) || !Object.hasOwn(binding.rows, i)) invalid("row index");
    const row = binding.rows[i];
    const snapshot = record(request.row);
    if (Object.keys(snapshot).length !== Object.keys(row).length ||
        Object.keys(row).some(k => row[k] !== snapshot[k])) invalid("stale row");
    event.row = { ...row };
  } else if (request.rowIndex !== undefined || request.row !== undefined) invalid("unexpected row");
  return event;
}
