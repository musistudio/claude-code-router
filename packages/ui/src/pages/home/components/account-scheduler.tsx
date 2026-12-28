import { parseSchedulerConfig, schedulerId, strategies, type SchedulerConfig, type SchedulerPolicy } from "@miwu/core/contracts/account-scheduler";
import { type AppConfig, Button, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle,
  Field, Input, Settings, TextAreaControl, Toggle, useState, X } from "../shared/index";
import { useResolvedAppLanguage } from "../shared/i18n";

import { SchedulerAccounts } from "./scheduler-accounts";
import { poolSelection, type AccountSelection } from "./scheduler-pool";

export type SaveScheduler = (enabled: boolean, settings: SchedulerConfig, selection?: AccountSelection) => void;

export function SchedulerExtension({ config, save }: { config: AppConfig; save: SaveScheduler }) {
  const entry = config.plugins.find(p => p.id === schedulerId);
  const enabled = !!entry && entry.enabled !== false;
  const [open, setOpen] = useState(false);
  const zh = useResolvedAppLanguage() === "zh";
  const title = zh ? "多账号调度" : "Account scheduler";
  let saved: SchedulerConfig;
  try { saved = parseSchedulerConfig(entry?.config); }
  catch (e) {
    return <div className="flex items-center justify-between gap-2 p-3 text-xs">
      <span role="alert" className="text-destructive">{title} · {String(e)}</span>
      <Button variant="outline" onClick={() => save(false, parseSchedulerConfig())}>{zh ? "重置并禁用" : "Reset and disable"}</Button>
    </div>;
  }
  return <>
    <div className="flex items-center gap-3 border-b px-2 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium">{title} <span className="ml-2 text-xs text-muted-foreground">{zh ? "内置" : "Built in"}</span></div>
        <div className="mt-1 text-xs text-muted-foreground">{zh ? "按账号限额、权重和会话选择上游，管理跨供应商模型组。" : "Route by quota, weight and session across accounts and model groups."}</div>
      </div>
      {enabled && <span className="text-xs text-muted-foreground">{saved.mode === "shadow" ? zh ? "仅观察" : "Shadow" : zh ? "执行中" : "Enforce"}</span>}
      <Toggle checked={enabled} onChange={value => save(value, saved)} />
      <Button aria-label={title} variant="ghost" size="iconSm" onClick={() => setOpen(true)}><Settings className="h-4 w-4" /></Button>
    </div>
    {open && <SchedulerDialog config={config} initial={saved} close={() => setOpen(false)}
      enabled={enabled} save={(active, settings, selection) => { save(active, settings, selection); setOpen(false); }} />}
  </>;
}

function SchedulerDialog({ config, initial, close, save, enabled }: {
  config: AppConfig; initial: SchedulerConfig; close: () => void; save: SaveScheduler; enabled: boolean;
}) {
  const zh = useResolvedAppLanguage() === "zh";
  const tr = (cn: string, en: string) => zh ? cn : en;
  const [accounts, setAccounts] = useState(true);
  const [selection, setSelection] = useState<AccountSelection>();
  const selected = selection?.selected ?? poolSelection(config, initial);
  const [draft, setDraft] = useState(initial);
  const activate = !!selection &&
    !!selected.length && draft.mode === "enforce" && (!enabled || initial.mode !== "enforce");
  const selectAccounts = (next: AccountSelection) => {
    if (next.selected.length > selected.length) setDraft(current => ({ ...current, mode: "enforce" }));
    setSelection(next);
  };
  const [provider, setProvider] = useState("");
  const [advanced, setAdvanced] = useState(JSON.stringify({ groups: draft.groups, quotaPools: draft.quotaPools }, null, 2));
  const [error, setError] = useState("");
  const policy = { ...draft.defaultPolicy, ...draft.providers[provider] };
  const change = (patch: Partial<SchedulerPolicy>) => setDraft(provider
    ? { ...draft, providers: { ...draft.providers, [provider]: { ...draft.providers[provider], ...patch } } }
    : { ...draft, defaultPolicy: { ...policy, ...patch } });
  const target = config.Providers.find(p => (p.id || p.name) === provider);
  const labels = { priority: "优先级", weighted: "平滑加权", smart: "综合额度", usage: "最低用量", pace: "额度消耗速度", fastest: "响应速度" };
  const select = (label: string, value: string, options: string[][], update: (value: string) => void) =>
    <Field label={label}><select className="h-8 w-full rounded-md border bg-background px-2 text-xs"
      value={value} onChange={e => update(e.target.value)}>{options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select></Field>;
  const number = (label: string, value: number, update: (value: number) => void, min = 0) =>
    <Field label={label}><Input type="number" min={min} step={1} value={value} onChange={e => update(Number(e.target.value))} /></Field>;
  function submit() {
    try {
      const parsed = JSON.parse(advanced);
      if (!Array.isArray(parsed?.groups) || !parsed.quotaPools) throw Error(tr("请同时保留 groups 和 quotaPools。", "Keep both groups and quotaPools."));
      const settings = parseSchedulerConfig({ ...draft, groups: parsed.groups, quotaPools: parsed.quotaPools });
      for (const group of settings.groups) for (const { model } of group.members) {
        const i = model.indexOf("/");
        if (!config.Providers.some(p => (p.name === model.slice(0,i) || p.id === model.slice(0,i)) && p.models.includes(model.slice(i+1))))
          throw Error(tr("找不到模型 ", "Unknown model ") + model);
      }
      for (const id of Object.keys(settings.providers)) {
        if (!config.Providers.some(p => (p.id || p.name) === id)) throw Error(tr("找不到供应商 ", "Unknown provider ") + id);
      }
      save(enabled || activate, settings, selection);
    } catch (e) { setError(String(e)); }
  }
  return <Dialog onOpenChange={v => !v && close()}>
    <DialogContent size="lg">
      <DialogHeader><DialogTitle>{tr("多账号调度", "Account scheduler")}</DialogTitle>
        <Button aria-label={tr("关闭", "Close")} onClick={close} size="iconSm" variant="ghost"><X className="h-4 w-4" /></Button></DialogHeader>
      <DialogBody className="space-y-4 text-xs">
        <div className="flex gap-1 border-b pb-2">
          <Button variant={accounts ? "outline" : "ghost"} onClick={() => setAccounts(true)}>{tr("登录与额度", "Sign-in and usage")}</Button>
          <Button variant={accounts ? "ghost" : "outline"} onClick={() => setAccounts(false)}>{tr("调度策略", "Routing policies")}</Button>
        </div>
        {accounts ? <SchedulerAccounts selected={selected} change={selectAccounts} /> : <>
        <div className="grid grid-cols-3 gap-3">
          {select(tr("运行模式", "Mode"), draft.mode, [["shadow",tr("仅观察", "Shadow")],["enforce",tr("执行", "Enforce")]],
            v => setDraft({ ...draft, mode: v as SchedulerConfig["mode"] }))}
          {number(tr("最多上游尝试", "Max attempts"), draft.maxUpstreamAttempts, maxUpstreamAttempts => setDraft({ ...draft, maxUpstreamAttempts }), 1)}
          {number(tr("总等待上限 (ms)", "Total wait (ms)"), draft.maxWaitMs, maxWaitMs => setDraft({ ...draft, maxWaitMs }))}
        </div>
        <p className="text-muted-foreground">{draft.mode === "shadow"
          ? tr("仅记录模拟选择，不改变流量。模型组仅在执行模式可用。", "Record simulated choices only. Groups require enforcement.")
          : tr("单进程内计量。停用或重启会清空窗口和冷却。关闭插件后恢复旧的饱和转发行为。", "Counters and cooldowns are process-local. Restart clears them. Disabling restores legacy overflow.")}</p>
        <div className="grid grid-cols-2 gap-3 border-t pt-3">
          {select(tr("策略范围", "Policy scope"), provider, [["",tr("全局默认", "Defaults")], ...config.Providers.map(p => [p.id || p.name, p.name]),
            ...Object.keys(draft.providers).filter(id => !config.Providers.some(p => (p.id || p.name) === id)).map(id => [id, id + tr("（已移除）", " (removed)")])], setProvider)}
          {select(tr("调度策略", "Strategy"), policy.strategy, strategies.map(v => [v, zh ? labels[v] : v]), v => change({ strategy: v as SchedulerPolicy["strategy"] }))}
          {select(tr("会话保持", "Affinity"), policy.affinity, [["off",tr("关闭","Off")],["turn",tr("单轮","Turn")],["session",tr("整会话","Session")]], v => change({ affinity: v as SchedulerPolicy["affinity"] }))}
          {select(tr("账号耗尽时", "On exhaustion"), policy.onExhausted, [["reject",tr("拒绝","Reject")],["next-allowed-model",tr("下一个获准模型","Next allowed model")]], v => change({ onExhausted: v as SchedulerPolicy["onExhausted"] }))}
          {number(tr("每账号并发", "In-flight per account"), policy.maxInFlightPerAccount, maxInFlightPerAccount => change({ maxInFlightPerAccount }), 1)}
          {number(tr("用量上限 (%)", "Usage cap (%)"), policy.hardUsagePercent, hardUsagePercent => change({ hardUsagePercent }), 1)}
          {number(tr("队列容量", "Queue capacity"), policy.queueLimit, queueLimit => change({ queueLimit }))}
          {number(tr("排队上限 (ms)", "Queue wait (ms)"), policy.queueWaitMs, queueWaitMs => change({ queueWaitMs }))}
        </div>
        <div className="flex items-center gap-2"><Toggle checked={policy.strictQuota} onChange={strictQuota => change({ strictQuota })} />
          {tr("无有效额度读数时拒绝请求", "Require fresh quota readings")}
          {provider && <Button variant="ghost" onClick={() => {
            const providers = { ...draft.providers };
            delete providers[provider];
            setDraft({ ...draft, providers });
          }}>{tr("恢复继承", "Reset overrides")}</Button>}</div>
        {target && <div className="space-y-1 rounded-md bg-muted/40 p-2">
          {tr("同档按权重分配。未填优先级时，优先级策略按位置，其余策略按第 1 档。", "Weights apply within tiers. Unset priorities use position for priority mode and tier 1 otherwise.")}
          {target.credentials?.map((c, i) => c.enabled !== false && <div key={i}>{c.label || c.name || c.id || i+1} · {tr("档位", "Tier")} {c.priority ?? (policy.strategy === "priority" ? i+1 : 1)} · {tr("权重", "Weight")} {c.weight ?? 1}</div>)}
        </div>}
        <Field label={tr("模型组与共享额度池 (JSON)", "Model groups and shared quota pools (JSON)")}>
          <TextAreaControl minHeight={110} value={advanced} onChange={setAdvanced} />
        </Field>
        <p className="text-muted-foreground">{tr("成员写供应商 ID/模型，额度池键写供应商 ID/凭据 ID。", "Use provider ID/model for members and provider ID/credential ID for pools.")}</p>
        </>}
        {selected.length > 0 && draft.mode === "shadow" && <p className="text-muted-foreground">
          {tr("仅观察模式下，登录账号不会接收流量。", "Signed-in accounts receive no traffic in shadow mode.")}</p>}
        {activate && <p className="text-muted-foreground">{tr("保存将启用插件并切换到执行模式，现有调度策略也将生效。", "Saving enables enforcement for all configured scheduling policies.")}</p>}
        {error && <div role="alert" className="text-destructive">{error}</div>}
      </DialogBody>
      <DialogFooter><Button variant="outline" onClick={close}>{tr("取消", "Cancel")}</Button>
        <Button onClick={submit}>{activate ? tr("启用调度并保存", "Enable and save") : tr("保存设置", "Save settings")}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
