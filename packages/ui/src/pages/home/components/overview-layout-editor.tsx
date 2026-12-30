import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, RotateCcw, Split, Trash2, X } from "lucide-react";
import {
  OVERVIEW_WIDGET_SIZE_VALUES, type GatewayProviderConfig, type ProviderAccountSnapshot, type OverviewChartDimension,
  type OverviewChartMetric, type OverviewChartVariant, type OverviewWidgetConfig
} from "@miwu/core/contracts/app";
import {
  createOverviewBalance, createOverviewChart, defaultOverviewSettings, isOverviewBalance, moveOverviewItem,
  OVERVIEW_CHART_TYPES, overviewItems, overviewMinimumSize, overviewSplitSelectors, resetOverviewCharts, splitOverviewBalance,
  type OverviewBalance, type OverviewItem
} from "@miwu/core/contracts/overview";
import type { SaveOverviewLayout } from "./overview-grid";
import { constrainOverviewWidgetSize, overviewWidgetVariantOptions } from "../shared/common";
import { providerAccountSnapshotKey } from "../shared/provider-accounts";
import { Button, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, Select, useAppText } from "../shared/index";

const labels: Record<OverviewChartVariant | OverviewChartDimension | OverviewChartMetric, string> = {
  "3d": "3D", flat: "Flat", bars: "Bars", table: "Table", dial: "Dial", donut: "Donut", bubble: "Bubble", sankey: "Sankey",
  model: "Model", provider: "Provider", auto: "Automatic", requests: "Requests", tokens: "Tokens", cost: "Estimated cost"
};

function ChartField<T extends string>({ title, values, value, onChange, label, disabled }: {
  title: string; disabled: boolean; values: readonly T[]; value: T; onChange: (value: T) => void; label: (key: T) => string;
}) {
  const t = useAppText();
  return <div className="min-w-0 space-y-1">
    <div className="text-[11px] text-muted-foreground">{t(title)}</div>
    <Select disabled={disabled} className="h-8 w-full text-xs" aria-label={t(title)} value={value}
      options={values.map(key => ({ value: key, label: label(key) }))}
      onValueChange={next => onChange(values.find(option => option === next)!)} />
  </div>;
}

function AccountFields({ item, choices, busy, onChange }: {
  item: OverviewBalance; choices: string[]; busy: boolean; onChange: (item: OverviewBalance) => void;
}) {
  const t = useAppText();
  const variants = overviewWidgetVariantOptions("account-balance");
  const selected = item.accountProviders ?? [];
  const group = selected.length > 1;
  function change(patch: Partial<OverviewBalance>) {
    const next = { ...item, ...patch };
    next.size = constrainOverviewWidgetSize(next.size, next.type, next.variant, next.accountProviders);
    onChange(next);
  }
  return <>
    <ChartField disabled={busy} title="Style" values={variants.map(v => v.value)} value={item.variant}
      label={key => t(variants.find(v => v.value === key)!.label)} onChange={variant => change({ variant })} />
    <ChartField disabled={busy} title="Account" values={["", ...(group ? ["group"] : []), ...choices.map(key => "/" + key)]}
      value={group ? "group" : selected.length ? "/" + selected[0] : ""}
      label={key => key === "group" ? selected.join(", ") : key ? key.slice(1) : t("All accounts")}
      onChange={key => {
        if (key === "group") return;
        const accountProvider = key.slice(1) || undefined;
        change({ accountProvider, accountProviders: accountProvider ? [accountProvider] : undefined });
      }} />
  </>;
}

export function OverviewLayoutEditor({ items, widgets, providers, accounts, onSave, onClose }: {
  items: OverviewItem[];
  widgets: OverviewWidgetConfig[];
  providers: GatewayProviderConfig[];
  accounts: ProviderAccountSnapshot[];
  onSave: SaveOverviewLayout;
  onClose: () => void;
}) {
  const t = useAppText();
  const optionLabel = (key: keyof typeof labels) => t(labels[key]);
  const [draft, setDraft] = useState(items);
  const selectors = accounts.map(providerAccountSnapshotKey);
  const active = providers.filter(p => p.account?.enabled || p.credentials?.some(c => c.account?.enabled)).map(p => p.name);
  const available = [...new Set([...selectors, ...active.filter(name => !accounts.some(account => account.provider === name))])];
  const choices = [...new Set([...providers.map(p => p.name), ...selectors, ...items.filter(isOverviewBalance).flatMap(item => item.accountProviders ?? [])])];
  const taken = [...widgets.filter(w => !isOverviewBalance(w)), ...draft];
  const [type, setType] = useState<string>(OVERVIEW_CHART_TYPES[0].type);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [original] = useState(() => JSON.stringify(items));
  const stale = original !== JSON.stringify(items);
  const list = useRef<HTMLDivElement>(null);

  function add() {
    const def = OVERVIEW_CHART_TYPES.find(item => item.type === type);
    setDraft([...draft, def ? createOverviewChart(def, taken) : createOverviewBalance(taken)]);
    requestAnimationFrame(() => list.current?.lastElementChild?.scrollIntoView({ block: "nearest" }));
  }

  async function save() {
    setBusy(true);
    try {
      if (await onSave(draft, setError)) onClose();
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent size="xl">
      <DialogHeader>
        <DialogTitle>{t("Customize layout")}</DialogTitle>
        <Button size="iconSm" variant="ghost" disabled={busy} aria-label={t("Close dialog")} onClick={onClose}><X className="h-4 w-4" /></Button>
      </DialogHeader>
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        <Select aria-label={t("Widget type")} className="h-8 w-[190px] text-xs" disabled={busy} value={type} onValueChange={setType}
          options={[...OVERVIEW_CHART_TYPES.map(def => ({ label: t(def.title), value: def.type })),
            { label: t("Account Balance"), value: "account-balance" }]} />
        <Button size="sm" variant="outline" disabled={busy} onClick={add}><Plus className="h-3.5 w-3.5" />{t("Add widget")}</Button>
        <p className="ml-auto text-xs text-muted-foreground">{t("Drag on the dashboard to reorder. Drag a corner to resize.")}</p>
      </div>
      <DialogBody>
        <div ref={list} className="space-y-2">
          {draft.map((item, i) => {
            const def = OVERVIEW_CHART_TYPES.find(entry => entry.type === item.type);
            const update = (patch: Partial<OverviewItem>) =>
              setDraft(draft.map(current => current === item ? { ...item, ...patch } as OverviewItem : current));
            const visibility = t(item.enabled ? "Hide widget" : "Show widget");
            const min = overviewMinimumSize(item);
            const sizes = OVERVIEW_WIDGET_SIZE_VALUES.filter(size => size.split(":").every(n => Number(n) >= min));
            const split = isOverviewBalance(item) ? overviewSplitSelectors(item, available) : [];
            return <div className="oa-edit-row" key={item.id} data-chart-editor-id={item.id} data-enabled={item.enabled}>
              <div className="min-w-0">
                <h4 className="truncate text-[13px] font-medium">{t(def?.title ?? "Account Balance")}</h4>
                <div title={item.id} className="truncate font-mono text-[11px] text-muted-foreground">{item.id}</div>
                {isOverviewBalance(item) && split.length > 1 && <Button unstyled className="mt-1 flex items-center gap-1 text-xs text-primary"
                  type="button" disabled={busy} onClick={() => setDraft(splitOverviewBalance(draft, item, split, widgets))}>
                  <Split size={12} />{t("Split accounts")} ({split.length})
                </Button>}
              </div>
              <div className="oa-edit-fields">
                <ChartField disabled={busy} title="Width × height" values={sizes} value={item.size}
                  label={size => size.replace(":", " × ")} onChange={size => update({ size })} />
                {isOverviewBalance(item) ? <AccountFields item={item} busy={busy} choices={choices} onChange={update} /> : def && <>
                  <ChartField disabled={busy} title="Style" values={def.variants} value={item.variant}
                    label={key => item.type === "requests-failures" && key === "bars" ? t("Bar") : optionLabel(key)}
                    onChange={variant => update({ variant })} />
                  {def.metrics && <ChartField disabled={busy} title="Default metric" label={key => optionLabel(key)}
                    values={def.metrics} value={item.metric ?? def.metrics[0]} onChange={metric => update({ metric })} />}
                  {def.dimensions && <ChartField disabled={busy} title="Group by" label={key => optionLabel(key)}
                    values={def.dimensions} value={item.dimension ?? def.dimensions[0]} onChange={dimension => update({ dimension })} />}
                </>}
              </div>
              <div className="oa-edit-actions flex items-center">
                <Button size="iconSm" variant="ghost" disabled={busy || i === 0} title={t("Move up")} aria-label={t("Move up")}
                  onClick={() => setDraft(moveOverviewItem(draft, i, i - 1))}><ArrowUp /></Button>
                <Button size="iconSm" variant="ghost" disabled={busy || i === draft.length - 1} title={t("Move down")} aria-label={t("Move down")}
                  onClick={() => setDraft(moveOverviewItem(draft, i, i + 1))}><ArrowDown /></Button>
                <Button size="iconSm" variant="ghost" disabled={busy} title={visibility} aria-label={visibility}
                  onClick={() => update({ enabled: !item.enabled })}>{item.enabled ? <Eye /> : <EyeOff />}</Button>
                <Button size="iconSm" variant="ghost" disabled={busy} title={t("Remove widget")} aria-label={t("Remove widget")}
                  className="hover:text-destructive" onClick={() => setDraft(draft.filter(current => current !== item))}><Trash2 /></Button>
              </div>
            </div>;
          })}
          {!draft.length && <div className="oa-empty text-sm text-muted-foreground">{t("No widgets configured")}</div>}
        </div>
      </DialogBody>
      {(stale || error) && !busy && <p className="px-5 text-xs text-destructive" role="alert">
        {stale ? t("The layout changed elsewhere. Reopen the editor to use the latest layout.") : error}
      </p>}
      <DialogFooter>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDraft(resetOverviewCharts(draft, widgets))}>
          {t("Reset charts")}
        </Button>
        <Button size="sm" variant="ghost" className="mr-auto" disabled={busy} onClick={() => {
          const defaults = defaultOverviewSettings();
          setDraft(overviewItems(defaults.overviewCharts, defaults.overviewWidgets));
        }}><RotateCcw className="h-3.5 w-3.5" />{t("Reset layout")}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onClose}>{t("Cancel")}</Button>
        <Button size="sm" disabled={busy || stale || original === JSON.stringify(draft)} onClick={() => void save()}>{t("Save layout")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
