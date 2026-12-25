import { useId, useState } from "react";
import { Check, Layers3, Search, SearchX, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { cloudProvider, formatCloudAmount, useCloudLabel, type CloudPanelProps } from "../shared/cloud";

const selectionLimit = 256;

export function CloudModels({ state, uid, run, config, dirty, busy }: CloudPanelProps) {
  const l = useCloudLabel();
  const prefix = useId();
  const { provider, keyId } = cloudProvider(config);
  const [choices, setChoices] = useState<string[]>();
  const [search, setSearch] = useState("");
  const models = state.offers ?? [];
  const available = new Set(models.map(m => m.id));
  const selected = new Set((choices ?? provider?.models ?? []).filter(id => available.has(id)));
  const query = search.trim().toLowerCase();
  const visible = models.filter(m => (m.name + " " + m.id).toLowerCase().includes(query));
  const unchanged = !!provider && provider.enabled !== false && state.keys?.some(k => k.id === keyId &&
    state.devices?.some(device => device.current && device.id === k.deviceId))
    && provider.models.length === selected.size && provider.models.every(id => selected.has(id));
  const hint = dirty ? l("请先保存本地配置", "Save local changes first")
    : selected.size >= selectionLimit ? l("最多选择 256 个模型", "Select up to 256 models")
    : choices && !selected.size ? l("请至少选择一个模型", "Select at least one model") : null;
  const priceUnit = (state.account?.currency ?? models[0]?.currency) + " / 1M tokens";
  return (
    <section aria-labelledby={prefix} className="overflow-hidden rounded-2xl border border-border bg-card">
      <header className="flex flex-wrap items-center gap-3 px-5 py-4">
        <h2 className="mr-auto flex items-center gap-2 text-[15px] font-semibold" id={prefix}>
          {l("云端模型", "Cloud models")}
          {state.offers && <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{models.length}</span>}
        </h2>
        {!!models.length && <>
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-[9px] text-muted-foreground" />
            <Input className="w-44 rounded-lg bg-card pl-8 pr-7" aria-label={l("搜索模型", "Search models")} placeholder={l("搜索模型", "Search models")}
              value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === "Escape") setSearch(""); }} />
            {search && <Button size="iconSm" variant="ghost" className="absolute right-0.5 top-0.5" aria-label={l("清空搜索", "Clear search")} onClick={() => setSearch("")}><X size={13} /></Button>}
          </div>
          <Button className={cn("rounded-lg", unchanged && "border-emerald-600/15 bg-emerald-500/10 text-emerald-700 shadow-none disabled:opacity-100 dark:text-emerald-400")}
            disabled={dirty || busy || !selected.size || unchanged || !config.configRevision || selected.size > selectionLimit}
            onClick={() => void run({ action: "connect", uid, configRevision: config.configRevision!, models: [...selected] })}>
            {unchanged && <Check size={15} />}
            {unchanged ? l("已接入", "Connected") : provider ? l("更新模型", "Update models") : l("接入 CCR", "Add to CCR")}
            {selected.size > 0 && " · " + selected.size}
          </Button>
        </>}
      </header>
      {hint && <p className="px-5 pb-3 text-right text-xs text-muted-foreground">{hint}</p>}
      {visible.length ? <div className="max-h-[max(216px,calc(100dvh-375px))] overflow-y-auto">
        <table className="w-full table-fixed border-separate border-spacing-0 text-left text-[13px]">
          <thead className="sticky top-0 z-30 bg-card text-xs text-muted-foreground">
            <tr className="bg-muted/50 [&>th]:border-y [&>th]:border-border/70 [&>th]:py-2 [&>th]:font-normal">
              <th scope="col" className="pl-5">{l("模型", "Model")}</th>
              <th scope="col" className="w-[28%] text-right">
                {l("输入", "Input")} <span className="ml-0.5 text-[11px]">({priceUnit})</span>
              </th>
              <th scope="col" className="w-[30%] pr-5 text-right">
                {l("输出", "Output")} <span className="ml-0.5 text-[11px]">({priceUnit})</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.map(m => {
              const checked = selected.has(m.id);
              const id = prefix + "-" + m.id;
              const disabled = busy || (!checked && selected.size >= selectionLimit);
              return <tr key={m.id} className={cn("transition-colors [&+tr>td]:border-t [&+tr>td]:border-border/70",
                checked ? "bg-primary/5 hover:bg-primary/10" : "hover:bg-muted/40", disabled && "opacity-60")}>
                <td>
                  <label className="flex min-h-16 cursor-pointer items-center gap-3 py-3 pl-5">
                    <Checkbox id={id} checked={checked} aria-label={m.id} disabled={disabled}
                      onCheckedChange={next => setChoices(next ? [...selected, m.id] : [...selected].filter(value => value !== m.id))} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium" title={m.name}>{m.name}</span>
                      {m.name !== m.id && <span className="block truncate font-mono text-[11px] leading-5 text-muted-foreground" title={m.id}>{m.id}</span>}
                    </span>
                  </label>
                </td>
                {[m.inputPerMillion, m.outputPerMillion].map((amount, i) =>
                  <td key={i} className="text-right tabular-nums last:pr-5">
                    <label htmlFor={id} className="block cursor-pointer break-all py-5">
                      {amount == null ? l("分项计价", "Metered") : formatCloudAmount(amount)}
                    </label>
                  </td>)}
              </tr>;
            })}
          </tbody>
        </table>
      </div> : <div className="flex flex-col items-center gap-3 border-t border-border py-10 text-[13px] text-muted-foreground">
        {query ? <SearchX size={23} /> : <Layers3 size={23} />}
        {!state.offers ? l("模型目录暂不可用", "Model catalog unavailable") : models.length
          ? l("没有匹配的模型", "No matching models") : l("暂无上架模型", "No models available yet")}
      </div>}
    </section>
  );
}
