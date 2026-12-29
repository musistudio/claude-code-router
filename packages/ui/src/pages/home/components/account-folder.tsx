import { useEffect, useRef, useState } from "react";
import { FolderOpen } from "lucide-react";
import type { PoolAutoStatus, AccountQuota, AccountFolder, SchedulerVendor } from "@miwu/core/contracts/app";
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
  const title = zh ? "额度耗尽时自动切号" : "Auto-switch when quota runs out";
  const descriptions = {
    idle: zh ? "等待检查" : "Waiting for check",
    checking: zh ? "正在检查额度…" : "Checking quota…",
    available: zh ? "当前账号仍有额度" : "Current account has quota",
    outside: zh ? "请先切换到号池内的订阅账号" : "Select a subscription account from this pool first.",
    unknown: zh ? "无法确认当前额度，保留原账号" : "Quota unknown. Keeping the current login.",
    empty: zh ? "暂无其他可用账号，稍后重试" : "No eligible account. Will retry.",
    switched: zh ? "已切换系统鉴权，已打开的客户端可能需要重启" : "Login updated. Running clients may need a restart.",
    failed: zh ? "切换失败，请检查鉴权文件和客户端设置" : "Switch failed. Check credentials and client settings."
  };
  async function sync(enabled?: boolean) {
    const seq = ++revision.current;
    if (enabled !== undefined) setBusy(true);
    try {
      const { auto } = await window.miwu!.manageSchedulerAccounts(enabled === undefined
        ? { action: "auto-status", vendor } : { action: "auto-switch", vendor, enabled });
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
  return <div className="space-y-1.5 border-b pb-3">
    <div className="flex items-center justify-between gap-2">
      <strong>{title}</strong>
      <Toggle ariaLabel={title} checked={!!status?.enabled} disabled={busy || !status} onChange={enabled => void sync(enabled)} />
    </div>
    <p className="leading-5 text-muted-foreground">{zh
      ? "桌面端运行时每分钟检查一次。任一周期耗尽后，按各账号最低的剩余百分比，选取号池中最高的账号替换系统鉴权。"
      : "Checks every minute while the desktop app runs. When any window runs out, switches the system login to the account with the highest minimum remaining percentage."}</p>
    {error ? <p role="alert">{zh ? "无法同步自动切号设置" : "Could not sync auto-switch settings."}</p>
      : status?.enabled && <p role="status">{descriptions[status.state]}</p>}
  </div>;
}

export function AccountFolderPicker({ vendor }: { vendor: SchedulerVendor }) {
  const zh = useResolvedAppLanguage() === "zh";
  const [folder, setFolder] = useState<AccountFolder>();
  const [quotas, setQuotas] = useState<Record<string, AccountQuota>>({});
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const target = vendor === "codex" ? "auth.json" : ".credentials.json";

  async function run(action: "pool-pick" | "pool-list" | "pool-clear" | "pool-switch") {
    setPending(true);
    setConfirm("");
    setMessage("");
    setError("");
    try {
      const result = await window.miwu!.manageSchedulerAccounts(action === "pool-switch"
        ? { action, vendor, id: confirm, confirm: true } : { action, vendor });
      if (action !== "pool-switch") setQuotas({});
      setFolder(result.folder);
      if (action === "pool-switch") window.dispatchEvent(new Event("miwu-folder-switched"));
      if (action === "pool-switch") setMessage(zh ? "鉴权已更新，请重新打开客户端。" : "Credentials updated. Reopen the client.");
    } catch (e) {
      const detail = String(e);
      setError(detail.includes("pool_system_directory") ? (zh ? "请选择独立的号池文件夹，避免覆盖客户端原文件。" : "Choose a folder separate from the client directory.")
        : detail.includes("pool_changed") ? (zh ? "号池或文件已变化，请刷新后重新选择。" : "Files changed. Refresh and select again.")
        : detail.includes("route_conflict") ? (zh ? "请检查客户端的路由设置和凭据存储方式。" : "Check client routing and credential storage.")
        : detail.includes("account_busy") ? (zh ? "账号正在使用，请稍后重试。" : "Account busy. Try again later.")
        : (zh ? "无法读取号池或写入鉴权，请检查文件和权限。" : "Check folder access and credential file permissions."));
    } finally { setPending(false); }
  }

  useEffect(() => {
    const reload = () => { void run("pool-list"); };
    reload();
    window.addEventListener("miwu-login-switched", reload);
    return () => window.removeEventListener("miwu-login-switched", reload);
  }, [vendor]);

  useEffect(() => {
    let stopped = false;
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
  }, [folder, vendor]);
  return <section className="space-y-2 rounded-lg border p-3 text-xs">
    <AutoSwitch vendor={vendor} />
    <div className="flex flex-wrap items-center gap-2">
      <strong className="mr-auto">{zh ? "号池文件夹" : "Account folder"}</strong>
      {folder && <>
        <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => void run("pool-list")}>{zh ? "刷新" : "Refresh"}</Button>
        <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => void run("pool-clear")}>{zh ? "取消关联" : "Unlink"}</Button>
      </>}
      <Button type="button" size="sm" disabled={pending} onClick={() => void run("pool-pick")}>
        <FolderOpen className="size-4" />{folder ? (zh ? "更换文件夹" : "Change folder") : (zh ? "选择文件夹" : "Choose folder")}
      </Button>
    </div>
    <p className="leading-5 text-muted-foreground">{zh
      ? `每个账号放一个与 ${target} 格式相同的文件，例如 account1.json、account2.json。只读取本层文件，切换时保留原文件。`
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
                {file.current && <span className="shrink-0 rounded bg-success/10 px-1.5 py-0.5 font-medium text-success">{zh ? "当前使用" : "In use"}</span>}
              </div>
              <p className="truncate text-muted-foreground">{file.email ? file.name : (zh ? "邮箱未知" : "Email unavailable")}</p>
            </div>
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setConfirm(file.id)}>{zh ? "切换账号" : "Switch account"}</Button>
          </div>
          <FolderQuota quota={file.apiKeyOnly ? { state: "unsupported", meters: [] } : quotas[file.id]} />
          {confirm === file.id && <div className="space-y-2 rounded-md bg-muted p-2">
            <p className="break-words">{zh ? `请先关闭客户端。确认使用 ${file.name} 更新系统 ${target}？原鉴权将备份为 ${target}.miwu-previous，仅保留上一份。`
              : `Close the client first. Update ${target} from ${file.name}? Only the latest backup is kept as ${target}.miwu-previous.`}</p>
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
