import { useId, useRef, useState, type ReactNode } from "react";
import { Check, LoaderCircle, X } from "lucide-react";
import type { PluginPageAction, PluginPageBlock, PluginPageField, PluginPageFieldValue, PluginPageRow } from "@miwu/core/contracts/plugin-page";
import { fieldDefault } from "@miwu/core/plugins/page-components";
import { Button, Checkbox, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle,
  Input, cn, copyTextToClipboard } from "../shared/index";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { PopoverContent } from "@/components/ui/popover";
import { computeFloatingLayout } from "@/components/ui/floating";
import { DiagnosticsAlertBanner, DiagnosticsSegmentedSwitch } from "./diagnostics-primitives";
import { RightDrawer } from "./right-drawer";
import { pageIcons, usePageKit } from "./plugin-page-kit";

function ActionPanel({ action, close, anchor }: {
  action: Extract<PluginPageAction, { blocks: PluginPageBlock[] }>;
  close: () => void;
  anchor: HTMLButtonElement;
}) {
  const { t, tr, render } = usePageKit();
  const label = t(action.label);
  const header = <DialogHeader>
    <DialogTitle>{label}</DialogTitle>
    <Button aria-label={tr("关闭","Close")} size="iconSm" variant="ghost" onClick={close}><X size={14} /></Button>
  </DialogHeader>;
  const body = <DialogBody className="space-y-3 pb-5 text-xs">{render(action.blocks)}</DialogBody>;
  if (action.type === "drawer") return <RightDrawer label={label} onClose={close}>{header}{body}</RightDrawer>;
  if (action.type === "popover") {
    const layout = computeFloatingLayout(anchor.getBoundingClientRect(), { minWidth: 320, preferredHeight: 400 });
    return <Dialog className="bg-transparent" onOpenChange={open => !open && close()}>
      <DialogContent aria-label={label} style={{ position: "fixed", left: layout.left, width: layout.width,
        maxHeight: layout.maxHeight, [layout.placement === "above" ? "bottom" : "top"]: layout.offset }}>
        <PopoverContent className="flex min-h-0 flex-col">{header}{body}</PopoverContent>
      </DialogContent>
    </Dialog>;
  }
  return <Dialog onOpenChange={open => !open && close()}><DialogContent size="lg">{header}{body}</DialogContent></Dialog>;
}

type Values = Record<string, PluginPageFieldValue>;

export function PageButton({ action, row, rowIndex, values, done, children }: {
  action: PluginPageAction;
  rowIndex?: number;
  row?: PluginPageRow;
  values?: Values;
  done?: () => void;
  children?: ReactNode;
}) {
  const { t, tr, invoke } = usePageKit();
  const [panel, setPanel] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef<HTMLButtonElement>(null);
  const command = !action.type || action.type === "command";
  const opensDialog = "blocks" in action || (command && action.opensDialog);
  const unavailable = command && !invoke;
  const label = t(action.label);
  const Icon = action.icon && pageIcons[action.icon];
  const tooltip = unavailable ? tr("此操作需要运行中的插件", "Start the plugin to use this action")
    : action.tooltip && t(action.tooltip);
  const needsConfirmation = action.confirm || action.variant === "destructive";
  async function execute() {
    if (busy || action.disabled || unavailable) return;
    setConfirm(false);
    setError("");
    if ("blocks" in action) { setPanel(true); return; }
    setBusy(true);
    try {
      if (action.type === "copy") await copyTextToClipboard(t(action.value));
      else await invoke!({ actionId: action.id, values, rowIndex, row });
      done?.();
      if (opensDialog) return;
      setSuccess(true);
      setTimeout(() => setSuccess(false), 1400);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }
  function start() {
    if (needsConfirmation) setConfirm(true);
    else void execute();
  }
  const button = <Button ref={ref} type={values ? "submit" : "button"} size="sm"
    variant={action.variant ?? (values ? "default" : "outline")} disabled={busy || action.disabled || unavailable}
    onClick={values ? undefined : start} aria-busy={busy} aria-haspopup={opensDialog ? "dialog" : undefined} aria-label={label}>
    {!opensDialog && busy ? <LoaderCircle size={14} className="animate-spin" />
      : !opensDialog && success ? <Check size={14} /> : Icon && <Icon size={14} />}
    <span className="max-w-56 truncate">{label}</span>
  </Button>;
  const trigger = tooltip ? <Tooltip content={tooltip}>{button}</Tooltip> : button;
  return <>
    {values ? <form className="space-y-3" onSubmit={e => { e.preventDefault(); start(); }}>
      <fieldset className="min-w-0 space-y-3" disabled={busy}>{children}</fieldset>
      <div className="flex justify-end">{trigger}</div>
    </form> : trigger}
    {error && <DiagnosticsAlertBanner>{error}</DiagnosticsAlertBanner>}
    {panel && "blocks" in action && ref.current &&
      <ActionPanel action={action} anchor={ref.current} close={() => setPanel(false)} />}
    {confirm && <Dialog onOpenChange={open => !open && setConfirm(false)}>
      <DialogContent size="sm">
        <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
        <DialogBody className="text-xs">{action.confirm ? t(action.confirm) : tr("确认执行此操作？","Proceed with this action?")}</DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirm(false)}>{tr("取消","Cancel")}</Button>
          <Button variant={action.variant === "destructive" ? "destructive" : "default"} onClick={execute}>{tr("确认","Confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </>;
}

export function PageActions({ items }: { items?: PluginPageAction[] }) {
  if (!items?.length) return null;
  return <div className="flex flex-wrap items-center gap-2">
    {items.map(action => <PageButton key={action.id} action={action} />)}
  </div>;
}

export function PageField({ field, value, onChange }: {
  field: PluginPageField; value: PluginPageFieldValue; onChange: (v: PluginPageFieldValue) => void;
}) {
  const id = useId();
  const { t } = usePageKit();
  const label = t(field.label);
  const props = { id, "aria-label": label, required: field.required, disabled: field.disabled };
  const placeholder = field.placeholder && t(field.placeholder);
  const toggle = field.type === "switch" || field.type === "checkbox";
  function control() {
    switch (field.type) {
      case "checkbox": case "switch": {
        const Toggle = field.type === "checkbox" ? Checkbox : Switch;
        return <Toggle {...props} checked={value === true} onCheckedChange={onChange} />;
      }
      case "textarea": return <Textarea {...props} value={String(value)} maxLength={4096} placeholder={placeholder}
        onChange={e => onChange(e.target.value)} />;
      case "select": return <Select {...props} value={String(value)} onValueChange={onChange}
        options={field.options.map(o => ({ label: t(o.label), value: o.value }))} />;
      case "segmented": return <fieldset disabled={field.disabled} className="min-w-0 overflow-x-auto">
        <DiagnosticsSegmentedSwitch aria-label={label} value={String(value)} onChange={onChange}
          options={field.options.map(o => ({ label: t(o.label), value: o.value }))} />
      </fieldset>;
      case "radio": return <div className="flex flex-wrap gap-3" role="radiogroup" aria-label={label}>
        {field.options.map(o => <label key={o.value} className="flex items-center gap-1.5">
          <Input type="radio" name={id} required={field.required} disabled={field.disabled} checked={o.value === value}
            onChange={() => onChange(o.value)} />{t(o.label)}
        </label>)}
      </div>;
      case "slider": return <div className="flex items-center gap-3">
        <Input {...props} type="range" min={field.min} max={field.max} step={field.step} value={Number(value)}
          className="flex-1" onChange={e => onChange(e.target.valueAsNumber)} />
        <output htmlFor={id} className="font-mono">{value}</output>
      </div>;
      case "number": return <Input {...props} type="number" value={String(value)} min={field.min} max={field.max}
        step={field.step ?? "any"} placeholder={placeholder} onChange={e => onChange(e.target.value === "" ? "" : e.target.valueAsNumber)} />;
      default: return <Input {...props} type={field.type === "input" ? "text" : field.type} maxLength={4096}
        value={String(value)} placeholder={placeholder} onChange={e => onChange(e.target.value)} />;
    }
  }
  return <div className={cn("min-w-0", toggle ? "flex items-center justify-between gap-2" : "space-y-1.5")}>
    <div>
      <Label htmlFor={id} className="text-xs">{label}{field.required && " *"}</Label>
      {field.description && <p className="mt-1 text-[11px] text-muted-foreground">{t(field.description)}</p>}
    </div>
    {control()}
  </div>;
}

export function PageForm({ form }: { form: Extract<PluginPageBlock, { type: "form" }> }) {
  const { t } = usePageKit();
  // Polling can refresh other blocks while the user is editing. Only override dirty keys.
  const [draft, setDraft] = useState<Values>({});
  const value = (f: PluginPageField) => draft[f.key] ?? fieldDefault(f);
  const values = Object.fromEntries(form.fields.filter(f => !f.disabled).map(f => [f.key, value(f)]));
  return <div className="space-y-3">
    {form.title && <h2 className="text-[13px] font-semibold">{t(form.title)}</h2>}
    <PageButton action={form.submit} values={values} done={() => setDraft({})}>
      {form.fields.map(f => <PageField key={f.key} field={f} value={value(f)}
        onChange={next => setDraft(current => ({ ...current, [f.key]: next }))} />)}
    </PageButton>
  </div>;
}
