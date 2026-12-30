import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { useEffect, useState } from "react";
import type { AccountGroup, AccountGroups, AccountProxySettings, SchedulerAccountRequest } from "@miwu/core/contracts/app";
import { agentSelectOption, Button, Input } from "../shared/index";
import { useResolvedAppLanguage } from "../shared/i18n";

const launchOptions = [agentSelectOption("codex"), agentSelectOption("pi")];
const blank = (): AccountGroup => ({ id: "", name: "", members: [], profiles: [], exits: {} });
const toggle = (values: string[], key: string) => values.includes(key) ? values.filter(v => v !== key) : [...values, key];

export function AccountGroupsPanel({ desktop }: { desktop?: boolean }) {
  const zh = useResolvedAppLanguage() === "zh";
  const tr = (cn: string, en: string) => zh ? cn : en;
  const [data, setData] = useState<AccountGroups>();
  const [proxies, setProxies] = useState<AccountProxySettings>();
  const [choice, setChoice] = useState("");
  const [draft, setDraft] = useState<AccountGroup>();
  const [remove, setRemove] = useState(false);
  const [model, setModel] = useState("");
  const [agent, setAgent] = useState<"codex" | "pi">("codex");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const members = data?.members.filter(m => m.kind === "codex") ?? [];
  const available = new Set(members.map(m => m.key));
  const groups = data?.groups.filter(g => g.members.some(key => available.has(key)));
  const active = groups?.find(g => g.id === choice);
  // Existing mixed groups remain launchable. Never replace a legacy allowlist with the subset visible here.
  const shared = active && (active.profiles.length > 0 || active.members.some(key => !available.has(key)));
  async function load(request: SchedulerAccountRequest = { action: "group-list" }, editId?: string) {
    setBusy(true);
    setError("");
    try {
      const result = await window.miwu!.manageSchedulerAccounts(request);
      if (request.action === "proxy-launch") return;
      const next = result.groups;
      if (!next) throw Error();
      setData(next);
      if (editId !== undefined) {
        const fresh = editId ? next.groups.find(g => g.id === editId) : blank();
        if (!fresh || fresh.profiles.length || fresh.members.some(key => !next.members.some(m => m.kind === "codex" && m.key === key)))
          throw Error("pool_changed");
        setDraft(fresh);
      }
      if (request.action === "group-save") setChoice(request.id ?? next.groups.at(-1)!.id);
      if (request.action === "group-delete") setChoice("");
      if (request.action !== "group-list") { setDraft(undefined); setRemove(false); }
      setProxies((await window.miwu!.manageSchedulerAccounts({ action: "proxy-list" })).proxies);
    } catch (err) {
      const message = String(err);
      setError(message.includes("proxy_exclusive") ? tr("独占节点已分配给其他账号。", "Another account owns this exclusive node.") :
        message.includes("group_in_use") ? tr("请先解除项目目录绑定。", "Unbind project directories first.") :
        message.includes("invalid_group_name") ? tr("请使用不重复的组名。", "Choose a unique group name.") :
        tr("账号、代理或分组已变化，请刷新并检查配置。", "Refresh and check accounts, groups and proxies."));
    } finally { setBusy(false); }
  }
  useEffect(() => {
    const update = (event: Event) => setProxies((event as CustomEvent<AccountProxySettings>).detail);
    const refresh = () => { if (!draft) void load(); };
    refresh();
    window.addEventListener("miwu-proxies-changed", update);
    window.addEventListener("miwu-members-changed", refresh);
    return () => {
      window.removeEventListener("miwu-proxies-changed", update);
      window.removeEventListener("miwu-members-changed", refresh);
    };
  }, [!!draft]);
  function edit(group: AccountGroup) {
    setRemove(false);
    void load({ action: "group-list" }, group.id);
  }
  return <fieldset disabled={busy} className="min-w-0 space-y-2 rounded-lg border p-3 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <strong>{tr("Codex 登录组", "Codex login groups")}</strong>
      <Select className="flex-1" aria-label={tr("选择账号组", "Account group")} disabled={!!draft}
        value={choice} onValueChange={setChoice}>
        <option value="">{tr("选择账号组", "Choose a group")}</option>
        {groups?.map(g => <option key={g.id} value={g.id}>{g.name} · {g.members.filter(k => available.has(k)).length}</option>)}
      </Select>
      {active && !shared && !draft && <Button type="button" variant="outline" size="sm" onClick={() => edit(active)}>{tr("编辑组", "Edit group")}</Button>}
      {!draft && <Button type="button" variant="outline" size="sm" onClick={() => edit(blank())}>{tr("新建组", "New group")}</Button>}
    </div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {draft && data ? <div className="space-y-2 border-t pt-2">
      <Input value={draft.name} maxLength={48} aria-label={tr("组名", "Group name")} placeholder={tr("组名，例如工作账号", "Group name")}
        onChange={e => setDraft({ ...draft, name: e.target.value })} />
      <p className="text-muted-foreground">{tr("只勾选可以共享对话和工具结果的账号。", "Choose accounts that may share history and tool results.")}
        {tr("轮换顺序按勾选顺序确定。", " Rotation follows selection order.")}</p>
      <div className="max-h-48 divide-y overflow-y-auto">
        {draft.members.filter(k => !data.members.some(m => m.key === k)).map(k => <label key={k} className="flex items-center gap-2 py-1">
          <Checkbox checked onChange={() => setDraft({ ...draft, members: toggle(draft.members, k) })} />
          {tr("账号不可用，请在桌面端检查或取消勾选以移除", "Unavailable login. Check on desktop or uncheck to remove.")} · {k.slice(0,8)}
        </label>)}
        {members.map(m => <div key={m.key} className="flex items-center gap-2 py-1">
          <label className="flex min-w-0 flex-1 items-center gap-2">
            <Checkbox checked={draft.members.includes(m.key)}
              onChange={() => setDraft({ ...draft, members: toggle(draft.members, m.key) })} />
            <span className="truncate">{m.label}</span><span className="text-muted-foreground">{m.kind}</span>
          </label>
        </div>)}
        {!members.length && <p>{tr("请先添加 Codex 登录。", "Add a Codex login first.")}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={!draft.name.trim() || !draft.members.length} onClick={() => void load({
          action: "group-save", id: draft.id || undefined, name: draft.name, members: draft.members, profiles: [],
          revision: data.revision })}>{tr("保存组", "Save group")}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(undefined)}>{tr("取消", "Cancel")}</Button>
        {draft.id && <Button type="button" size="sm" variant="ghost" className="ml-auto text-destructive"
          onClick={() => remove ? void load({ action: "group-delete", id: draft.id, revision: data.revision }) : setRemove(true)}>
          {remove ? tr("确认删除", "Confirm deletion") : tr("删除组", "Delete group")}</Button>}
      </div>
    </div> : <>
      <p className="leading-5 text-muted-foreground">{tr("按组选用 Codex 登录，自动切号只影响当前任务。新账号会收到对话和工具结果。", "Launch with Codex logins from this group. Only this task switches automatically. The next login receives history and tool results.")}</p>
      {shared && <p className="text-muted-foreground">{tr("此共享组仅可用于启动。", "This shared group is available for launch only.")}</p>}
      {active && <div className="flex flex-wrap items-center gap-2">
        <Select className="w-28" aria-label={tr("使用此组启动", "Launch client")} value={agent} options={launchOptions}
          onValueChange={value => setAgent(value === "pi" ? "pi" : "codex")} />
        {agent === "pi" && <Input className="max-w-52" aria-label={tr("模型 ID", "Model ID")} placeholder={tr("输入 Codex 模型 ID", "Codex model ID")}
          value={model} onChange={e => setModel(e.target.value)} />}
        {desktop ? <Button type="button" size="sm" disabled={!proxies?.bindings.codex || agent === "pi" && !model.trim()}
          onClick={() => void load({ action: "proxy-launch", vendor: "codex", groupId: active.id, agent, model: model.trim() })}>
          {tr("用此组启动", "Launch group")} {agent === "pi" ? "Pi" : "Codex"} ↗</Button>
          : <code className="break-all">miwu account run {agent} --pool --group {active.id}{agent === "pi" ? " --model <id>" : ""}</code>}
        {!proxies?.bindings.codex && <span>{tr("请先绑定 Codex 代理池。", "Bind a Codex proxy pool first.")}</span>}
      </div>}
    </>}
  </fieldset>;
}
