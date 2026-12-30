import { accountPolicy, migrateSchedulerPlugin, parseSchedulerConfig, schedulerId, strategies, type AccountLimits, type AccountPolicy, type SchedulerAccountGroup, type SchedulerConfig, type SchedulerPolicy } from "@miwu/core/contracts/account-scheduler";
import type { SchedulerVendor } from "@miwu/core/contracts/app";
import { Select } from "@/components/ui/select";
import { strategyLabels } from "@miwu/core/plugins/built-ins/account-scheduler/page";
import { type AppConfig, Badge, Button, CircleAlert, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle,
  Input, Layers3, Settings, Toggle, useEffect, useState, X } from "../shared/index";
import { useResolvedAppLanguage } from "../shared/i18n";
import type { ReactNode } from "react";

import { ExtensionCard, ExtensionChip, ExtensionIconTile } from "./extension-card";
import { PageField } from "./plugin-page-controls";
import { SchedulerAccounts } from "./scheduler-accounts";
import { poolSelection, type AccountSelection } from "./scheduler-pool";

export type SaveScheduler = (enabled: boolean, settings: SchedulerConfig, selection?: AccountSelection) => void;

export function SchedulerExtension({ config, save, pageAction }: { config: AppConfig; save: SaveScheduler; pageAction?: ReactNode }) {
  const entry = config.plugins.find(p => p.id === schedulerId);
  const enabled = !!entry && migrateSchedulerPlugin(entry).enabled !== false;
  const [open, setOpen] = useState<"accounts" | "policies">();
  const zh = useResolvedAppLanguage() === "zh";
  const title = zh ? "多账号调度" : "Account scheduler";
  let saved: SchedulerConfig;
  try { saved = parseSchedulerConfig(entry?.config); }
  catch (e) {
    return (
      <ExtensionCard
        actions={
          <Button onClick={() => save(false, parseSchedulerConfig())} size="sm" variant="outline">
            {zh ? "重置并禁用" : "Reset and disable"}
          </Button>
        }
        badge={<Badge variant="danger">{zh ? "配置异常" : "Invalid"}</Badge>}
        description={<span className="text-destructive" role="alert">{String(e)}</span>}
        enabled={false}
        icon={
          <div aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-destructive/25 bg-destructive/10 text-destructive">
            <CircleAlert className="size-4.5" />
          </div>
        }
        title={title}
      />
    );
  }
  const capabilityChips = zh
    ? ["账号管理", "并发限制", "额度限制"]
    : ["Accounts", "Concurrency", "Usage caps"];
  return <>
    <ExtensionCard
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <Button aria-haspopup="dialog" onClick={() => setOpen("accounts")} size="sm" variant="outline">
            {zh ? "账号管理" : "Account management"}
          </Button>
          <Button aria-haspopup="dialog" onClick={() => setOpen("policies")} size="sm" variant="outline">
            <Settings className="h-3.5 w-3.5" />
            {zh ? "调度策略" : "Routing policies"}
          </Button>
          {pageAction}
        </div>
      }
      badge={<Badge variant="secondary">{zh ? "内置" : "Built in"}</Badge>}
      chips={capabilityChips.map((chip) => (
        <ExtensionChip key={chip}>{chip}</ExtensionChip>
      ))}
      description={zh ? "为网关请求选择 Codex 或 Claude Code 账号，按账号限制并发和用量。" : "Schedule Codex and Claude Code logins within their concurrency and usage limits."}
      enabled={enabled}
      footerEnd={<Toggle ariaLabel={title} checked={enabled} onChange={value => save(value, saved)} />}
      icon={
        <ExtensionIconTile active={enabled} tone="indigo">
          <Layers3 className="size-4.5" />
        </ExtensionIconTile>
      }
      title={title}
    />
    {open && <SchedulerDialog kind={open} config={config} initial={saved} close={() => setOpen(undefined)}
      enabled={enabled} save={(active, settings, selection) => { save(active, settings, selection); setOpen(undefined); }} />}
  </>;
}

type SchedulerDialogProps = {
  config: AppConfig; initial: SchedulerConfig; close: () => void; save: SaveScheduler; enabled: boolean;
};

export function SchedulerDialog({ kind, ...props }: SchedulerDialogProps & { kind: "accounts" | "policies" }) {
  return kind === "accounts" ? <AccountsDialog {...props} /> : <PoliciesDialog {...props} />;
}

function GroupPicker({ vendor, groups, defaultStrategy, disabled, update }: {
  vendor: SchedulerVendor;
  groups: SchedulerAccountGroup[];
  defaultStrategy: SchedulerPolicy["strategy"];
  disabled: boolean;
  update: (groups: SchedulerAccountGroup[], members?: string[]) => void;
}) {
  const zh = useResolvedAppLanguage() === "zh";
  const tr = (cn: string, en: string) => zh ? cn : en;
  const [confirm, setConfirm] = useState(false);
  const options = groups.filter(g => g.vendor === vendor);
  const active = options.find(g => g.active);
  const duplicate = active && options.some(g => g !== active && g.name.trim().toLowerCase() === active.name.trim().toLowerCase());
  const incomplete = active && (duplicate || !active.name.trim() || !active.members.length);
  function choose(group?: SchedulerAccountGroup) {
    setConfirm(false);
    const next = groups.map(g => g.vendor === vendor ? { ...g, active: g === group } : g);
    if (group && !groups.includes(group)) next.push(group);
    update(next, group?.members);
  }
  function edit(patch: Partial<Pick<SchedulerAccountGroup, "name" | "strategy">>) {
    setConfirm(false);
    update(groups.map(g => g === active ? { ...g, ...patch } : g));
  }
  return <fieldset disabled={disabled} className="min-w-0 space-y-2 rounded-lg border p-3">
    <div className="flex items-center gap-2">
      <strong>{tr("账号分组", "Account groups")}</strong>
      <Select className="flex-1" aria-label={tr("选择账号组", "Account group")} disabled={disabled || incomplete}
        value={active ? String(options.indexOf(active)) : ""}
        onValueChange={value => choose(value === "" ? undefined : options[Number(value)])}
        options={[
          { value: "", label: tr("不分组 · 默认策略", "No group · Default strategy") },
          ...options.map((g, i) => ({ value: String(i), label: (g.name.trim() || tr("新账号组", "New group")) + " · " + g.members.length }))
        ]} />
      <Button type="button" size="sm" variant="outline" disabled={incomplete || groups.length >= 64}
        onClick={() => choose({ vendor, name: "", members: [], strategy: defaultStrategy, active: true })}>
        {tr("新建组", "New group")}
      </Button>
    </div>
    {active && <>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1">
          <span>{tr("组名", "Group name")}</span>
          <Input aria-label={tr("组名", "Group name")} aria-invalid={duplicate} maxLength={48} value={active.name}
            placeholder={tr("例如工作账号", "e.g. Work")} onChange={e => edit({ name: e.target.value })} />
        </label>
        <PageField field={{ type: "select", key: "groupStrategy", label: tr("组内调度策略", "Group strategy"), disabled,
          options: strategies.map(value => ({ value, label: strategyLabels[value] })) }}
          value={active.strategy} onChange={value => edit({ strategy: value as SchedulerPolicy["strategy"] })} />
      </div>
      <div className="flex items-center justify-between gap-2">
        {duplicate ? <p className="text-destructive">{tr("该组名已使用，请换个名称。", "This group name is already in use.")}</p>
        : <p className="text-muted-foreground">{active.strategy === "priority"
          ? tr("按下方勾选顺序优先使用组内账号。", "Use checked accounts in selection order.")
          : tr("保存后仅调度下方勾选的组内账号。", "After saving, only accounts checked below are used.")}</p>}
        <Button type="button" size="sm" variant="ghost" className="shrink-0 text-destructive"
          onClick={() => confirm ? update(groups.filter(g => g !== active)) : setConfirm(true)}>
          {confirm ? tr("确认删除", "Confirm deletion") : tr("删除组", "Delete group")}
        </Button>
      </div>
    </>}
  </fieldset>;
}

function AccountsDialog({ config, initial, enabled, ...props }: SchedulerDialogProps) {
  const zh = useResolvedAppLanguage() === "zh";
  const tr = (cn: string, en: string) => zh ? cn : en;
  const [selection, setSelection] = useState<AccountSelection>();
  const [groups, setGroups] = useState(initial.accountGroups ?? []);
  const [limits, setLimits] = useState(initial.accountLimits ?? {});
  const initialAccounts = poolSelection(config, initial);
  const selected = selection?.selected ?? initialAccounts;
  const activate = !enabled && selected.some(id => !initialAccounts.includes(id));
  function selectAccounts(next: AccountSelection, vendor: SchedulerVendor) {
    const ids = new Set(next.accounts.filter(a => a.vendor === vendor).map(a => a.id));
    setGroups(current => current.map(g => g.vendor === vendor && g.active
      ? { ...g, members: next.selected.filter(id => ids.has(id)) } : g));
    setSelection(next);
  }
  function changeLimit(id: string, key: keyof AccountLimits, value: string) {
    setLimits(current => {
      const next = { ...current };
      const entry = { ...current[id] };
      if (value === "") delete entry[key];
      else entry[key] = Number(value);
      if (Object.keys(entry).length) next[id] = entry;
      else delete next[id];
      return next;
    });
  }
  return <SchedulerDialogFrame {...props} title={tr("账号管理", "Account management")}
    activate={activate} enabled={enabled} settings={{ ...initial, accountGroups: groups, accountLimits: limits }} selection={selection}>
    <SchedulerAccounts selected={selected} change={selectAccounts} groups={groups} renderGroups={(vendor, data, busy) =>
      <GroupPicker vendor={vendor} groups={groups} disabled={busy} defaultStrategy={accountPolicy(initial, vendor).strategy}
        update={(next, members) => {
          setGroups(next);
          if (!members) return;
          const ids = new Set(data.accounts.filter(a => a.vendor === vendor).map(a => a.id));
          setSelection({ ...data, selected: [...selected.filter(id => !ids.has(id)), ...members.filter(id => ids.has(id))] });
        }} />} renderLimits={a => {
      const defaults = accountPolicy(initial, a.vendor);
      const field = (key: keyof AccountLimits, label: string, max: number) =>
        <label className="min-w-0 space-y-1">
          <span>{label}</span>
          <Input type="number" min={1} max={max} step={1} aria-label={a.label + " · " + label}
            placeholder={tr("默认 ", "Default ") + defaults[key]} value={limits[a.id]?.[key] ?? ""}
            onChange={e => changeLimit(a.id, key, e.target.value)} />
        </label>;
      return <div className="mt-2 grid grid-cols-2 gap-3">
        {field("maxInFlightPerAccount", tr("并发上限", "Concurrency limit"), 10000)}
        {field("hardUsagePercent", tr("用量上限 (%)", "Usage cap (%)"), 100)}
      </div>;
    }} />
  </SchedulerDialogFrame>;
}

function PoliciesDialog({ initial, ...props }: SchedulerDialogProps) {
  const zh = useResolvedAppLanguage() === "zh";
  const tr = (cn: string, en: string) => zh ? cn : en;
  const [changes, setChanges] = useState<AccountPolicy>(initial.accountPolicy ?? {});
  const settings = { ...initial, accountPolicy: changes };
  const policy = accountPolicy(settings, "codex");
  const claude = accountPolicy(settings, "claude-code");
  const mixed = policy.strategy !== claude.strategy;
  const strategyOptions = strategies.map(value => ({ value, label: strategyLabels[value] }));
  const number = (key: keyof AccountLimits, label: string, max: number) =>
    <PageField field={{ type: "number", key, label, min: 1, max, step: 1,
      placeholder: policy[key] !== claude[key] ? tr("沿用各自设置", "Keep existing limits") : undefined }}
      value={policy[key] === claude[key] ? policy[key] || "" : ""}
      onChange={value => setChanges({ ...changes, [key]: value === "" ? 0 : Number(value) })} />;
  return <SchedulerDialogFrame {...props} title={tr("调度策略", "Routing policies")} settings={settings}>
    <PageField field={{ type: "select", key: "strategy", label: tr("调度策略", "Strategy"),
      options: mixed ? [{ value: "", label: tr("沿用各自策略", "Keep existing strategies") }, ...strategyOptions] : strategyOptions }}
      value={mixed ? "" : policy.strategy} onChange={value => setChanges({ ...changes, strategy: value as SchedulerPolicy["strategy"] })} />
    {initial.accountGroups?.some(g => g.active) &&
      <p className="text-muted-foreground">{tr("已选账号组的客户端使用组内策略。", "Clients with an active group use its strategy.")}</p>}
    {policy.strategy === "earliest-reset" && !mixed &&
      <p className="text-muted-foreground">{tr("优先使用周额度最早重置的账号。", "Prefer the account whose weekly quota resets first.")}</p>}
    <div className="grid grid-cols-2 gap-3">
      {number("maxInFlightPerAccount", tr("默认并发上限", "Default concurrency limit"), 10000)}
      {number("hardUsagePercent", tr("默认用量上限 (%)", "Default usage cap (%)"), 100)}
    </div>
    <p className="leading-5 text-muted-foreground">{tr(
      "单个账号可在「账号管理」中单独设置。任一有效额度周期达到上限时，暂停给该账号分配新请求。",
      "Override limits in Account management. When any current usage window reaches its cap, new requests skip that account.")}</p>
    {policy.strictQuota !== claude.strictQuota
      ? <PageField field={{ type: "select", key: "strictQuota", label: tr("无有效额度读数时", "Missing usage data"), options: [
          { value: "", label: tr("沿用各自设置", "Keep existing settings") },
          { value: "skip", label: tr("跳过账号", "Skip account") },
          { value: "allow", label: tr("允许调度", "Allow scheduling") }
        ] }} value="" onChange={value => { if (value) setChanges({ ...changes, strictQuota: value === "skip" }); }} />
      : <PageField field={{ type: "switch", key: "strictQuota", label: tr("无有效额度读数时跳过账号", "Skip accounts without current usage data") }}
          value={policy.strictQuota} onChange={value => setChanges({ ...changes, strictQuota: value === true })} />}
  </SchedulerDialogFrame>;
}

function SchedulerDialogFrame({ close, save, enabled, title, settings, selection, activate, children }:
  Pick<SchedulerDialogProps, "close" | "save" | "enabled"> & {
    title: string; settings: SchedulerConfig; selection?: AccountSelection; activate?: boolean; children: ReactNode;
  }) {
  const zh = useResolvedAppLanguage() === "zh";
  const tr = (cn: string, en: string) => zh ? cn : en;
  const [error, setError] = useState("");
  useEffect(() => setError(""), [settings.accountGroups, settings.accountLimits, settings.accountPolicy]);
  function submit() {
    try {
      save(enabled || !!activate, parseSchedulerConfig(settings), selection);
    } catch (e) {
      const message = String(e);
      setError(message.includes("accountGroups.name") ? tr("请输入组名，同一客户端下的组名不能重复。", "Enter a unique group name for this client.") :
        message.includes("accountGroups.members") ? tr("请为每个账号组勾选至少一个账号。", "Choose at least one account for each group.") :
        message.includes("maxInFlightPerAccount") ? tr("并发上限须为 1 至 10000 的整数。", "Use a whole number from 1 to 10,000 for concurrency.") :
        message.includes("hardUsagePercent") ? tr("用量上限须为 1 至 100 的整数。", "Use a whole number from 1 to 100 for usage.") : message);
    }
  }
  return <Dialog onOpenChange={v => !v && close()}>
    <DialogContent size="lg">
      <DialogHeader><DialogTitle>{title}</DialogTitle>
        <Button aria-label={tr("关闭", "Close")} onClick={close} size="iconSm" variant="ghost"><X className="h-4 w-4" /></Button></DialogHeader>
      <DialogBody className="space-y-4 text-xs">
        {children}
        {activate && <p className="text-muted-foreground">{tr("保存后将启用多账号调度，网关会按当前策略分配请求。", "Saving enables the scheduler and applies the current policies to gateway requests.")}</p>}
        {error && <div role="alert" className="text-destructive">{error}</div>}
      </DialogBody>
      <DialogFooter><Button variant="outline" onClick={close}>{tr("取消", "Cancel")}</Button>
        <Button onClick={submit}>{activate ? tr("启用调度并保存", "Enable and save") : tr("保存设置", "Save settings")}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
