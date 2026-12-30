import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { AccountExit, useProxyRevision } from "./account-proxy";
import { useEffect, useRef, useState } from "react";
import { FolderOpen } from "lucide-react";
import type { AccountSwitchPolicy, PoolAutoStatus, AccountQuota, AccountFolder, SchedulerVendor } from "@miwu/core/contracts/app";
import { Button, Toggle } from "../shared/index";
import { useResolvedAppLanguage } from "../shared/i18n";

export function FolderQuota({ quota }: { quota?: AccountQuota }) {
  const zh = useResolvedAppLanguage() === "zh";
  const periods: Record<string, string> = zh
    ? { "5h": "5 小时", weekly: "7 天", daily: "每日", monthly: "每月", primary: "主额度", secondary: "次额度" }
    : { weekly: "7d", daily: "Daily", monthly: "Monthly", primary: "Primary", secondary: "Secondary" };
  if (!quota) return <p className="text-muted-foreground">{zh ? "正在查询额度…" : "Checking quota…"}</p>;
  if (quota.state !== "ready") return <p className="text-muted-foreground">
    {quota.state === "unsupported" ? (zh ? "API Key 不提供订阅额度" : "Subscription quota unavailable for API keys")
      : quota.state === "reauth" ? (zh ? "鉴权已失效，请更新文件" : "Sign-in expired. Update the file.")
      : (zh ? "暂时无法获取额度，请刷新重试" : "Quota unavailable. Refresh to retry.")}
  </p>;
  return <div className="space-y-1">
    {quota.meters.map(m => {
      const remaining = Math.max(0, Math.min(100, m.remaining!));
      const reset = Date.parse(m.resetAt ?? "");
      const period = periods[m.window ?? ""] ?? m.window ?? m.label;
      return <div key={m.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
        <span className="w-12">{period}</span>
        <meter aria-label={period} className="w-20" min={0} max={100} low={10} high={30} optimum={100} value={remaining} />
        <span className="font-medium tabular-nums text-foreground">{zh ? "剩余 " : ""}{+remaining.toFixed(1)}%{zh ? "" : " left"}</span>
        <span className="ml-auto">{Number.isFinite(reset)
          ? (zh ? "重置于 " : "Resets ") + new Date(reset).toLocaleString(zh ? "zh-CN" : "en-US",
            { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
          : (zh ? "重置时间未知" : "Reset time unavailable")}</span>
      </div>;
    })}
  </div>;
}

function AutoSwitch({ vendor }: { vendor: SchedulerVendor }) {
  const zh = useResolvedAppLanguage() === "zh";
  const [status, setStatus] = useState<PoolAutoStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const revision = useRef(0);
  const lastSwitch = useRef<string>();
  const title = zh ? "自动切换账号" : "Auto-switch accounts";
  const policy: AccountSwitchPolicy = status?.policy ?? { strategy: "quota", threshold: 0 };
  const descriptions = {
    idle: zh ? "等待检查" : "Waiting for check",
    checking: zh ? "正在检查额度…" : "Checking quota…",
    available: zh ? "当前账号仍有额度" : "Current account has quota",
    outside: zh ? "请先切换到号池内的订阅账号" : "Select a subscription account from this pool first.",
    unknown: zh ? "无法确认当前额度，保留原账号" : "Quota unknown. Keeping the current login.",
    empty: zh ? "暂无其他可用账号，稍后重试" : "No eligible account. Will retry.",
    waiting: zh ? "已达到切换条件，等待号池 CLI 全部退出后再检查。" : "Waiting for all pool CLIs to exit before checking again.",
    switched: vendor === "codex" && !policy.systemLogin ? zh ? "任务已换号，系统登录保持不变。" : "Task switched. System login unchanged."
      : zh ? "系统鉴权已切换。" : "System login updated.",
    failed: zh ? "切换失败，请检查鉴权文件和客户端设置" : "Switch failed. Check credentials and client settings."
  };
  async function sync(enabled?: boolean, change?: Partial<AccountSwitchPolicy>) {
    const seq = ++revision.current;
    if (enabled !== undefined) setBusy(true);
    try {
      const { auto } = await window.miwu!.manageSchedulerAccounts(enabled === undefined
        ? { action: "auto-status", vendor } : { action: "auto-switch", vendor, enabled, policy: { ...policy, ...change } });
      if (seq !== revision.current || !auto) return;
      if (auto.switchedAt && auto.switchedAt !== lastSwitch.current) {
        window.dispatchEvent(new Event("miwu-login-switched"));
        window.dispatchEvent(new Event("miwu-folder-switched"));
      }
      lastSwitch.current = auto.switchedAt;
      setStatus(auto);
      setError(false);
    } catch { if (seq === revision.current) setError(true); }
    finally { if (seq === revision.current) setBusy(false); }
  }
  useEffect(() => {
    void sync();
    return () => { revision.current++; };
  }, [vendor]);
  useEffect(() => {
    if (busy || (!status?.enabled && !error)) return;
    const timer = window.setInterval(() => void sync(), 5000);
    return () => window.clearInterval(timer);
  }, [busy, status?.enabled, error]);
  return <div className="space-y-2 border-b pb-3">
    <div className="flex items-center justify-between gap-2">
      <strong>{title}</strong>
      <Toggle ariaLabel={title} checked={!!status?.enabled} disabled={busy || !status} onChange={enabled => void sync(enabled)} />
    </div>
    <fieldset disabled={busy || !status?.policy} className="grid min-w-0 grid-cols-2 gap-3">
      <div className="min-w-0 space-y-1">
        <span>{zh ? "切号策略" : "Switching strategy"}</span>
        <Select aria-label={zh ? "切号策略" : "Switching strategy"} value={policy.strategy}
          onValueChange={value => void sync(!!status?.enabled, { strategy: value as AccountSwitchPolicy["strategy"] })}>
          <option value="quota">{zh ? "剩余额度优先" : "Most quota left"}</option>
          <option value="earliest-reset">{zh ? "最早重置优先" : "Earliest reset"}</option>
          <option value="round-robin">{zh ? "顺序轮换" : "Round robin"}</option>
        </Select>
      </div>
      <div className="min-w-0 space-y-1">
        <span>{zh ? "切换条件" : "Switch when"}</span>
        <Select aria-label={zh ? "切换条件" : "Switch when"} value={policy.threshold}
          onValueChange={value => void sync(!!status?.enabled, { threshold: Number(value) })}>
          {[...new Set([0, 5, 10, 20, 30, policy.threshold])].sort((a, b) => a - b).map(n =>
            <option key={n} value={n}>{n === 0 ? zh ? "额度耗尽" : "Quota exhausted"
              : (zh ? "剩余额度 ≤ " : "Quota left ≤ ") + n + "%"}</option>)}
        </Select>
      </div>
    </fieldset>
    <p className="leading-5 text-muted-foreground">{policy.strategy === "earliest-reset"
      ? zh ? (vendor === "codex" ? "新任务首次选账号和换号时，" : "换号时，") + "优先使用周额度最早重置的账号。重置时间相同或都未知时，选择剩余额度更多的账号。"
        : (vendor === "codex" ? "For new tasks and switches, " : "When switching, ") + "prefer the earliest weekly reset. If times match or are all unknown, prefer more remaining quota."
      : policy.strategy === "round-robin"
        ? zh ? "按组内勾选顺序、文件名或账号名称依次选择下一个可用账号。" : "Rotate by group selection order, filename or login name."
        : zh ? "取各周期中最低的剩余百分比，优先使用该值最高的账号。" : "Compare each login’s lowest remaining percentage and prefer the highest."}
      {zh ? " 只选各周期剩余额度都高于阈值的账号。" : " All quota windows must exceed the threshold."}</p>
    {status?.enabled && vendor === "codex" && <label className="flex items-start gap-2 rounded-md bg-muted/40 p-2 leading-5">
      <Checkbox className="mt-1" checked={!!policy.systemLogin} disabled={busy || !status.policy}
        onChange={e => void sync(true, { systemLogin: e.target.checked })} />
      <span>{zh ? "同时自动切换 Codex 系统登录" : "Also switch the Codex system login automatically"}
        <span className="block text-muted-foreground">{zh
          ? "满足切换条件时，桌面端等待号池 CLI 退出，再更新 auth.json 并备份上一次登录。仅在同一文件夹或已保存的未分组登录之间切换。"
          : "When the threshold is reached, wait for pool CLIs to exit, back up the last login and update auth.json. Only ungrouped accounts in the same folder or saved login list are eligible."}</span>
      </span>
    </label>}
    <p className="leading-5 text-muted-foreground">{vendor === "codex"
      ? zh ? "开启后，活跃的号池会话每分钟检查额度。未选组时仅同一文件夹内的未分组账号可互换。Codex 和 Pi 无需重启。切号后会尝试自动重连，无需输入「继续」。未完成的文字可能重新生成。新账号会收到当前对话上下文和工具结果。"
        : "Active pool sessions check quota every minute when enabled. Ungrouped logins switch only within the same folder. Codex and Pi try to reconnect without a restart or prompt. Unfinished text may be regenerated. New logins receive history and tool results."
      : zh ? "开启后，桌面端每分钟检查一次。达到阈值时，等待号池 CLI 全部退出，复核额度后再切换系统登录。"
      : "When enabled, the desktop app checks every minute. At the threshold it waits for pool CLIs to exit and rechecks quota before switching the system login."}</p>
    {error ? <p role="alert">{zh ? "无法同步自动切号设置" : "Could not sync auto-switch settings."}</p>
      : status?.enabled && <p role="status">{status.lastEvent && <span className="break-all">
        {[new Date(status.lastEvent.at).toLocaleTimeString(), status.lastEvent.agent, status.lastEvent.session,
          status.lastEvent.group, status.lastEvent.label, status.lastEvent.node].filter(Boolean).join(" · ")} ·{" "}
      </span>}{status.lastEvent?.reason === "reauth" ? zh ? "登录已失效，请重新授权。" : "Please sign in again."
        : status.lastEvent?.reason === "proxy" ? zh ? "代理不可用或出口发生变化。" : "Proxy unavailable or IP changed."
        : status.lastEvent?.reason === "refresh" ? zh ? "已更新该账号的凭据。" : "Refreshed this login."
        : descriptions[status.state]}</p>}
  </div>;
}

type FolderImport = {
  busy: boolean;
  select: (file: AccountFolder["files"][number]) => void;
};

export function AccountFolderPicker({ vendor, schedule }: { vendor: SchedulerVendor; schedule?: FolderImport }) {
  const zh = useResolvedAppLanguage() === "zh";
  const proxyRevision = useProxyRevision();
  const [folder, setFolder] = useState<AccountFolder>();
  const importing = !!schedule;
  const [quotas, setQuotas] = useState<Record<string, AccountQuota>>({});
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const target = vendor === "codex" ? "auth.json" : ".credentials.json";

  async function run(action: "pool-pick" | "pool-list" | "pool-clear" | "pool-switch", proxyChanged = false) {
    setPending(true);
    setConfirm("");
    setMessage("");
    setError("");
    try {
      const result = await window.miwu!.manageSchedulerAccounts(action === "pool-switch"
        ? { action, vendor, id: confirm, confirm: true } : { action, vendor });
      if (proxyChanged) {
        // Pinning one exit should not send a quota request for every other account.
        const previous = new Map(folder?.files.map(f => [f.id, f.proxy?.nodeId]));
        const keep = new Set(result.folder?.files.filter(f => previous.get(f.id) === f.proxy?.nodeId).map(f => f.id));
        setQuotas(old => Object.fromEntries(Object.entries(old).filter(([id]) => keep.has(id))));
      } else if (action !== "pool-switch") setQuotas({});
      setFolder(result.folder);
      if (action === "pool-pick" || action === "pool-clear") window.dispatchEvent(new Event("miwu-members-changed"));
      if (action === "pool-switch") window.dispatchEvent(new Event("miwu-folder-switched"));
      if (action === "pool-switch") setMessage(zh ? "系统鉴权已更新。" : "System login updated.");
    } catch (e) {
      const detail = String(e);
      setError(detail.includes("pool_system_directory") ? (zh ? "请选择独立的号池文件夹，避免覆盖客户端原文件。" : "Choose a folder separate from the client directory.")
        : detail.includes("pool_changed") ? (zh ? "号池或文件已变化，请刷新后重新选择。" : "Files changed. Refresh and select again.")
        : detail.includes("route_conflict") ? (zh ? "请检查客户端的路由设置和凭据存储方式。" : "Check client routing and credential storage.")
        : detail.includes("account_busy") ? (zh ? "请等待带参数的命令或脚本结束。若号池终端仍在运行，请退出后重试。" : "Wait for scripts and commands with arguments to finish. Close any unresponsive pool terminals and try again.")
        : (zh ? "无法读取号池或写入鉴权，请检查文件和权限。" : "Check folder access and credential file permissions."));
    } finally { setPending(false); }
  }

  useEffect(() => {
    const reload = () => { void run("pool-list"); };
    void run("pool-list", true);
    window.addEventListener("miwu-login-switched", reload);
    return () => window.removeEventListener("miwu-login-switched", reload);
  }, [vendor, proxyRevision]);

  useEffect(() => {
    let stopped = false;
    if (importing) return; // Do not query every file before the user chooses an account and proxy.
    const queue = folder?.files.filter(file => !file.apiKeyOnly && !quotas[file.id]) ?? [];
    async function worker() {
      while (!stopped) {
        const file = queue.shift();
        if (!file) return;
        let quota: AccountQuota = { state: "unavailable", meters: [] };
        try {
          const result = await window.miwu!.manageSchedulerAccounts({ action: "pool-quota", vendor, id: file.id, name: file.name });
          quota = result.quota ?? quota;
        } catch { /* A changed or unreadable file must not block the other accounts. */ }
        if (!stopped) setQuotas(old => ({ ...old, [file.id]: quota }));
      }
    }
    for (let i = 0; i < 3; i++) void worker();
    return () => { stopped = true; };
  }, [folder, vendor, importing]);
  return <section className="space-y-2 rounded-lg border p-3 text-xs">
    {!schedule && <AutoSwitch vendor={vendor} />}
    <div className="flex flex-wrap items-center gap-2">
      <strong className="mr-auto">{zh ? "账号文件夹" : "Account folder"}</strong>
      {folder && <>
        <Button type="button" variant="ghost" size="sm" disabled={pending || schedule?.busy} onClick={() => void run("pool-list")}>{zh ? "刷新" : "Refresh"}</Button>
        <Button type="button" variant="ghost" size="sm" disabled={pending || schedule?.busy} onClick={() => void run("pool-clear")}>{zh ? "取消关联" : "Unlink"}</Button>
      </>}
      <Button type="button" size="sm" disabled={pending || schedule?.busy} onClick={() => void run("pool-pick")}>
        <FolderOpen className="size-4" />{folder ? (zh ? "更换文件夹" : "Change folder") : (zh ? "选择文件夹" : "Choose folder")}
      </Button>
    </div>
    <p className="leading-5 text-muted-foreground">{schedule
      ? zh ? `每个账号放一个 ${target} 格式的 JSON 文件。导入会立即保存独立副本，保留原文件和系统登录。已有账号会直接勾选。`
        : `Use one JSON file per account in ${target} format. Import saves a private copy immediately and leaves originals and system sign-in unchanged. Existing accounts are selected without replacement.`
      : zh ? `每个账号放一个与 ${target} 格式相同的文件，例如 account1.json、account2.json。只读取本层文件，切换时保留原文件。`
      : `Use one ${target} file per account, named account1.json, account2.json, etc. Only top-level files are read. Originals stay unchanged.`}</p>
    {folder && <>
      <p className="break-all font-mono text-muted-foreground">{folder.directory}</p>
      {folder.unavailable ? <p role="alert">{zh ? "无法访问文件夹，请重新选择。" : "Folder unavailable. Choose another."}</p>
        : <p>{zh ? `可用 ${folder.files.length} 个账号，跳过 ${folder.skipped} 个无效文件` : `${folder.files.length} accounts · ${folder.skipped} invalid files skipped`}</p>}
      <div className="max-h-80 divide-y overflow-y-auto">
        {folder.files.map(file => <div key={file.id} className="space-y-1 py-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate font-semibold" title={file.email}>{file.email || file.name}</span>
                {!schedule && file.current && <span className="shrink-0 rounded bg-success/10 px-1.5 py-0.5 font-medium text-success">{zh ? "当前使用" : "In use"}</span>}
              </div>
              <p className="truncate text-muted-foreground">{file.email ? file.name : (zh ? "邮箱未知" : "Email unavailable")}</p>
            </div>
            {schedule ? file.apiKeyOnly
              ? <span className="text-muted-foreground">{zh ? "仅支持订阅账号" : "Subscription required"}</span>
              : <Button type="button" size="sm" variant="outline" disabled={pending || schedule.busy}
                  onClick={() => schedule.select(file)}>{zh ? "导入并勾选" : "Import and select"}</Button>
              : <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setConfirm(file.id)}>{zh ? "切换账号" : "Switch account"}</Button>}
          </div>
          {(!schedule || !file.apiKeyOnly) && <AccountExit vendor={vendor} id={file.id} fileName={file.name} label={file.email || file.name} assignment={file.proxy} />}
          {!schedule && <FolderQuota quota={file.apiKeyOnly ? { state: "unsupported", meters: [] } : quotas[file.id]} />}
          {!schedule && confirm === file.id && <div className="space-y-2 rounded-md bg-muted p-2">
            <p>{vendor === "codex"
              ? zh ? "跟随系统登录的 Codex 号池会话将用新账号继续对话，请确认可以共享当前上下文。指定组的会话不受影响。" : "Codex sessions following the system login will share context with the new account. Named groups are unaffected."
              : zh ? "立即切换会中断所有号池交互终端的任务，请先保存工作。" : "Switching now interrupts tasks in all interactive pool terminals. Save your work first."}</p>
            <p className="break-words">{zh ? `确认使用 ${file.name} 更新系统 ${target}？原鉴权将备份为 ${target}.miwu-previous，仅保留上一份。`
              : `Update ${target} from ${file.name}? Only the latest backup is kept as ${target}.miwu-previous.`}</p>
            <Button size="sm" type="button" onClick={() => void run("pool-switch")}>{zh ? "确认切换" : "Confirm switch"}</Button>
            <Button size="sm" type="button" variant="ghost" onClick={() => setConfirm("")}>{zh ? "取消" : "Cancel"}</Button>
          </div>}
        </div>)}
      </div>
    </>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </section>;
}
