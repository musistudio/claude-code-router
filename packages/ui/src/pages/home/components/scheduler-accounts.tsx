import { FolderQuota } from "./account-folder";
import { useEffect, useRef, useState } from "react";
import type { AccountQuota, SchedulerAccount, SchedulerAccountRequest, SchedulerAccountResult } from "@miwu/core/contracts/app";
import { Button, Input, Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle, X, copyTextToClipboard } from "../shared/index";
import { useResolvedAppLanguage } from "../shared/i18n";
import type { AccountSelection } from "./scheduler-pool";

type Props = { authOnlyVendor?: SchedulerAccount["vendor"]; selected: string[]; change?: (selection: AccountSelection) => void };

export function DirectAccountsButton({ config }: { config: import("@miwu/core/contracts/app").AppConfig }) {
  const [open, setOpen] = useState(false);
  const zh = useResolvedAppLanguage() === "zh";
  const selected = (config.Providers ?? []).flatMap(p => p.credentials?.flatMap(c =>
    c.enabled !== false && c.authRef?.match(/^(codex|claude):/) ? [c.authRef.split(":")[1]] : []) ?? []);
  return <>
    <Button size="sm" type="button" variant="outline" onClick={() => setOpen(true)}>{zh ? "直连账号" : "Direct accounts"}</Button>
    {open && <Dialog onOpenChange={value => !value && setOpen(false)}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{zh ? "直连账号" : "Direct accounts"}</DialogTitle>
          <Button aria-label={zh ? "关闭" : "Close"} size="iconSm" variant="ghost" onClick={() => setOpen(false)}><X className="size-4" /></Button>
        </DialogHeader>
        <DialogBody className="space-y-4 text-xs"><SchedulerAccounts selected={selected} /></DialogBody>
      </DialogContent>
    </Dialog>}
  </>;
}

export function AccountMeters({ account }: { account: SchedulerAccount }) {
  const zh = useResolvedAppLanguage() === "zh";
  const time = (s: string) => new Date(s).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const data = account.snapshot;
  return <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
    {data?.meters.map(m => <div key={m.id} className="flex items-center gap-2">
      <span>{m.window === "weekly" ? (zh ? "7 天" : "7d") : m.window}</span>
      <meter className="w-16" min={0} max={100} low={10} high={30} optimum={100} value={m.remaining ?? 0} />
      <span>{Math.floor(m.remaining ?? 0)}% {zh ? "可用" : "left"}</span>
      {m.resetAt && <span>{time(m.resetAt)} {zh ? "重置" : "reset"}</span>}
    </div>)}
    {!data?.meters.length && (account.vendor === "claude-code" ?
      (zh ? "等待官方 CLI 首次上报额度" : "Waiting for first CLI usage report") :
      (zh ? "暂无额度读数" : "No quota reading"))}
    {!!data?.meters.length && <span>{zh ? "更新于 " : "Updated "}{time(data.updatedAt)}</span>}
    {account.retryAt && <span>{zh ? "预计恢复 " : "Retry "}{time(account.retryAt)}</span>}
  </div>;
}

function LoginQuota({ account }: { account: SchedulerAccount }) {
  const [quota, setQuota] = useState<AccountQuota>();
  useEffect(() => {
    let active = true;
    const unavailable: AccountQuota = { state: "unavailable", meters: [] };
    window.miwu?.manageSchedulerAccounts({ action: "login-quota", vendor: account.vendor, id: account.id })
      .then(result => { if (active) setQuota(result.quota ?? unavailable); })
      .catch(() => { if (active) setQuota(unavailable); });
    return () => { active = false; };
  }, [account.id, account.vendor, account.snapshot?.updatedAt]);
  return <div className="mt-2">
    {quota?.state === "unavailable" && account.snapshot?.meters.length
      ? <AccountMeters account={account} /> : <FolderQuota quota={quota} />}
  </div>;
}

export function SchedulerAccounts({ selected, change, authOnlyVendor }: Props) {
  const zh = useResolvedAppLanguage() === "zh";
  const tr = (a: string, b: string) => zh ? a : b;
  const [data, setData] = useState<SchedulerAccountResult>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [check, setCheck] = useState<SchedulerAccountResult["check"]>();
  const direct = !change;
  const vendors: SchedulerAccount["vendor"][] = authOnlyVendor ? [authOnlyVendor] : ["codex", "claude-code"];
  const command = data?.shellCommand || "miwu";
  async function copy(text: string) {
    try { await copyTextToClipboard(text); setNotice(tr("已复制命令，请在本机终端运行。", "Command copied. Run it in your local shell.")); }
    catch { setError(text); }
  }
  const [alias, setAlias] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState("");
  const sequence = useRef(0);
  const pending = data?.login?.state === "pending";
  const messages: Record<string, string> = {
    file_auth_required: tr("此账号未使用文件存储，请通过官方客户端切换登录。", "This account requires sign-in through the native client."),
    unsafe_auth_path: tr("无法安全替换鉴权文件，请检查文件类型和权限。", "Check the credential file type and permissions."),
    use_account_manager: tr("当前目录是独立账号目录，请改用系统目录。", "Select the native system directory instead of an isolated login."),
    account_busy: tr("该账号正在使用中，请稍后重试。", "Account in use. Try again later."),
    reset_first: tr("请先为此客户端选择跟随系统。", "Select Follow system before signing out."),
    account_missing: tr("找不到已保存的登录，请重新选择。", "Saved login unavailable. Choose another."),
    route_conflict: tr("发现路由覆盖。请检查连接设置。", "Routing overrides found. Check connection settings."),
    selection_changed: tr("其他窗口更改了默认账号，请刷新后重试。", "Selection changed elsewhere. Refresh and try again."),
    reauth: tr("请先重新登录该账号。", "Sign in to this account again."),
    cli_missing: tr("请安装对应的官方 CLI，并确保 miwu 能在 PATH 中找到它。", "Install the official CLI and make it available on miwu's PATH."),
    login_failed: tr("未完成登录。请检查官方 CLI 版本和网络后重试。", "Sign-in did not complete. Check the CLI version and connection."),
    already_added: tr("这个账号已在列表里。", "This account is already listed."),
    different_account: tr("账号不匹配。请用原账号重新授权，或选择添加账号。", "Use the original account to sign in again or add another account."),
    pause_first: tr("请先取消勾选该账号并保存，再退出登录。", "Pause and save the account before signing out."),
    login_pending: tr("请先完成当前登录。", "Finish the current sign-in first.")
  };
  async function run(request: SchedulerAccountRequest) {
    const seq = ++sequence.current;
    if (request.action !== "list") { setBusy(true); setError(""); setNotice(""); setCheck(undefined); }
    try {
      if (!window.miwu) throw Error("miwu unavailable");
      const result = await window.miwu.manageSchedulerAccounts(request);
      if (sequence.current !== seq) return;
      setData(result);
      if (request.action === "login") setAlias("");
      if (result.check) setCheck(result.check);
      if (request.action === "switch-auth") window.dispatchEvent(new Event("miwu-login-switched"));
      if (request.action === "switch-auth") setNotice(tr("已更新系统鉴权。请重新打开原生客户端。直连默认账号未变。", "System credentials updated. Reopen the native client. Direct defaults are unchanged."));
      if (request.action === "use") setNotice(tr("已设为直连默认账号，下次启动生效。", "Selected for new direct sessions."));
      if (request.action === "reset") setNotice(tr("已跟随系统，原有系统配置可能使用网关。", "Following system settings, which may use a gateway."));
      if (result.launched) setNotice(tr("已启动 ", "Started ") + result.launched);
    } catch (e) {
      const message = String(e);
      setError(messages[Object.keys(messages).find(k => message.includes(k)) ?? ""] ??
        tr("操作失败，请检查本机的 CLI 和 miwu 服务。", "Check the local CLI and miwu service."));
    } finally { if (sequence.current === seq) setBusy(false); }
  }
  useEffect(() => {
    if (busy) return;
    const reload = () => { void run({ action: "list", poolVendor: authOnlyVendor }); };
    if (!data || authOnlyVendor) reload();
    const timer = window.setInterval(reload, pending ? 1200 : 10000);
    if (authOnlyVendor) window.addEventListener("miwu-folder-switched", reload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("miwu-folder-switched", reload);
    };
  }, [busy, pending, authOnlyVendor]);
  const status = {
    ready: tr("已登录", "Signed in"), limited: tr("限流中", "Limited"), reauth: tr("需重新登录", "Sign in again"),
    unavailable: tr("查询失败", "Check failed"), login: tr("登录中", "Signing in")
  };
  return <div className="space-y-3">
    {authOnlyVendor ? <p className="text-xs leading-5 text-muted-foreground">
      {tr("也可通过浏览器授权添加账号。切换时仅更新系统目录中的", "You can also sign in with your browser. Switching updates only")}{" "}
      <code>{authOnlyVendor === "codex" ? "auth.json" : ".credentials.json"}</code>
      {tr("，保留原有配置和会话历史。", " while keeping settings and history.")}
    </p> : direct ? <>
      <p className="text-sm leading-5">{tr("使用官方 CLI 直连，无需运行网关。每个账号有独立的配置和历史，切换只影响新会话。",
        "Use the official CLI without the gateway. Each login has its own settings and history. Changes affect new sessions only.")}</p>
      <details className="rounded-md border p-2.5 text-muted-foreground">
        <summary className="cursor-pointer font-medium text-foreground">{tr("让终端中的 claude 和 codex 使用默认账号", "Use defaults with claude and codex in your terminal")}</summary>
        <p className="mt-2 leading-5">{tr("未启用 Shell 集成时，选择仅对从本应用启动的直连会话生效。先预览更改，再确认安装，重新打开终端。", "Without shell integration, only direct launches through this app use the selection. Preview, confirm and open a new shell.")}</p>
        {["install", "install --confirm", "status", "remove --confirm"].map(s => {
          const line = command + " account shell " + s;
          return <button type="button" className="mt-1 flex w-full justify-between rounded bg-muted px-2 py-1 text-foreground" key={s} onClick={() => void copy(line)}>
            <code>{line}</code><span>{tr("复制", "Copy")}</span></button>;
        })}
      </details>
    </> : <p className="text-muted-foreground">{tr("通过本机官方 CLI 登录。每个账号独立保存，不改默认登录。勾选账号并保存后才参与调度。",
      "Sign in with the local CLI. Each login is isolated from your default. Select accounts and save to start scheduling.")}</p>}
    <div className="flex flex-wrap items-center gap-2">
      <Input className="max-w-48" placeholder={tr("备注名（可选）", "Optional nickname")} maxLength={64} value={alias} onChange={e => setAlias(e.target.value)} />
      {vendors.map(vendor => <Button key={vendor} disabled={busy || pending} variant="outline"
        onClick={() => void run({ action: "login", vendor, label: alias, directOnly: direct })}>
        {tr("添加 ", "Add ")}{vendor === "codex" ? "Codex" : "Claude Code"}</Button>)}
    </div>
    {pending && <div role="status" className="flex items-center justify-between rounded-md bg-muted p-2">
      {tr("等待浏览器授权，完成后此处会自动更新。", "Finish signing in in your browser. This list updates automatically.")}
      <Button variant="ghost" onClick={() => void run({ action: "cancel", id: data!.login!.id })}>{tr("取消登录", "Cancel sign-in")}</Button></div>}
    {notice && <p role="status" className="rounded-md bg-muted px-3 py-2">{notice}</p>}
    {check && <p role="status" className="rounded-md border px-3 py-2">
      {check.conflicts.length ? tr("发现覆盖项，请保留组织策略并检查来源。", "Review overrides and retain managed policy.") + " " + check.conflicts.join(", ") :
        tr("所查目录未发现路由覆盖。启动时还会检查项目和参数。", "No routing override found in this home. Projects and flags are checked at launch.")}
    </p>}
    {(error || data?.login?.error) && <p role="status" className="text-xs">{error || messages[data!.login!.error!]}</p>}
    {vendors.map(vendor => {
      const codex = vendor === "codex";
      const rows = data?.accounts.filter(a => a.vendor === vendor) ?? [];
      const current = data?.direct?.defaults[vendor];
      const fileAuth = data?.fileAuthVendors?.includes(vendor);
      const authFile = codex ? "auth.json" : ".credentials.json";
      const client = codex ? "codex" : "claude";
      const revision = data?.direct?.revision ?? 0;
      return <section key={vendor} className="rounded-lg border">
        <div className="flex items-center gap-2 bg-muted/30 px-3 py-2">
          <div className="flex-1">
            {authOnlyVendor ? <strong>{tr("浏览器授权账号", "Browser logins")}</strong> : direct ? <div className="flex flex-wrap items-center gap-2">
              <strong className="text-sm">{codex ? "Codex" : "Claude Code"}</strong>
              <span className="mr-auto text-muted-foreground">{current ? rows.find(a => a.id === current)?.label || tr("登录不可用", "Unavailable") : tr("跟随系统", "Follow system")}</span>
              <Button size="sm" variant="ghost" disabled={!current || busy} onClick={() => void run({ action: "reset", vendor, revision })}>{tr("跟随系统", "Follow system")}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run({ action: "check", vendor, id: current })}>{tr("检查连接设置", "Check settings")}</Button>
            </div> : <>
            <div className="font-medium">{codex ? "Codex" : "Claude Code"} · {rows.filter(a => selected.includes(a.id)).length}/{rows.length}</div>
            <div className="mt-1 text-muted-foreground">{codex ?
              tr("自动创建 Codex-OAuth 供应商。为客户端选择其模型，遇限流自动切换。", "Choose a model from the new Codex-OAuth provider for request failover.") :
              tr("保存后在 Claude Code 档案中选择 Claude-OAuth 的模型，应用档案后直接启动 claude。", "Save, select a Claude-OAuth model in your Claude Code profile, apply it and start claude.")}</div></>}
          </div>
        </div>
        {!direct && !codex && <div className="space-y-1 border-t px-3 py-2 text-muted-foreground">
          <p>{tr("仅限本机 Claude Code。请只勾选可以共享会话、文件内容和工具结果的账号。",
            "Local Claude Code only. Choose accounts authorized to receive the conversation, files and tool results.")}</p>
          {rows.filter(a => selected.includes(a.id)).length === 1 &&
            <p className="text-warning">{tr("再勾选一个账号即可在限流时自动切换。", "Select another account to enable automatic failover.")}</p>}
        </div>}
        {authOnlyVendor && data && !fileAuth && <p role="alert" className="border-t px-3 py-2">
          {tr("当前服务不支持此客户端的号池，请检查服务版本和凭据存储方式。", "Check the service version and credential store. Switching is unavailable.")}
        </p>}
        {authOnlyVendor && fileAuth && !rows.length && <p className="border-t px-3 py-3 text-muted-foreground">
          {tr("暂无浏览器授权账号。", "Add an account and complete sign-in in your browser.")}
        </p>}
        {rows.map(a => {
          const checked = selected.includes(a.id);
          return <div key={a.id} className="border-t px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              {change && <label className="flex items-center gap-1">
                <input type="checkbox" className="accent-primary" checked={checked} aria-label={tr("调度 ", "Schedule ") + a.label}
                  onChange={e => change({ accounts: data!.accounts, models: data?.codexModels ?? [],
                    selected: e.target.checked ? [...selected, a.id] : selected.filter(id => id !== a.id) })} />
                {tr("调度", "Use")}
              </label>}
              <span className="max-w-52 truncate font-medium" title={a.label}>{a.label}</span>
              {authOnlyVendor && a.email && a.email !== a.label && <span className="truncate text-muted-foreground">{a.email}</span>}
              {authOnlyVendor && a.current && <span className="font-medium text-success">{tr("当前使用", "In use")}</span>}
              <span className={"mr-auto " + (a.state === "ready" ? "text-muted-foreground" : "text-warning")}>{status[a.state]}</span>
              {direct && <>
                {checked && <span className="text-muted-foreground">{tr("已加入调度池", "In gateway pool")}</span>}
                {fileAuth && <Button size="sm" variant="outline" disabled={busy || pending || a.state === "reauth"}
                  onClick={() => setConfirm("auth:" + a.id)}>{tr("仅切换鉴权", "Switch credentials only")}</Button>}
              </>}
              {direct && !authOnlyVendor && <>
                {a.id === current ? <span className="font-medium text-primary">{tr("✓ 直连默认", "✓ Default")}</span> :
                  <Button size="sm" variant="outline" disabled={busy || pending} onClick={() => void run({ action: "use", id: a.id, vendor, revision })}>{tr("设为默认", "Set default")}</Button>}
                <Button size="sm" variant="outline" disabled={busy || pending} onClick={() => data?.shellCommand
                  ? void run({ action: "direct", vendor, id: a.id })
                  : void copy(command + " account run " + client + " --account " + a.id)}>
                  {data?.shellCommand ? tr("本次使用 ↗", "Use once ↗") : tr("复制启动命令", "Copy launch command")}</Button>
              </>}
              {!authOnlyVendor && !codex && <Button variant="ghost" disabled={busy || pending}
                title={tr("在官方 Claude Code 中打开 /usage", "Open /usage in Claude Code")}
                onClick={() => {
                  if (!direct) void run({ action: "claude-usage", id: a.id });
                  else if (data?.shellCommand) void run({ action: "direct", vendor, id: a.id, usage: true });
                  else void copy(command + " account run claude --account " + a.id + " -- /usage");
                }}>{direct && !data?.shellCommand ? tr("复制查额度命令", "Copy usage command") : tr("查额度 ↗", "Usage ↗")}</Button>}
              <Button variant="ghost" disabled={busy || pending} onClick={() => void run({ action: "refresh", id: a.id })}>
                {codex ? tr("查额度", "Check quota") : tr("同步状态", "Sync status")}</Button>
              <Button variant="ghost" disabled={busy || pending} onClick={() => void run({ action: "login", vendor, id: a.id, directOnly: direct })}>{tr("重新登录", "Sign in again")}</Button>
              {!authOnlyVendor && !checked && a.id !== current && <Button variant="ghost" disabled={busy || pending} onClick={() => {
                if (confirm === a.id) { setConfirm(""); void run({ action: "logout", id: a.id }); }
                else setConfirm(a.id);
              }}>{confirm === a.id ? tr("确认退出", "Confirm logout") : tr("退出", "Sign out")}</Button>}
            </div>
            {direct && fileAuth && confirm === "auth:" + a.id && <div className="mt-2 space-y-2 rounded-md bg-muted p-2">
              <p>{tr(`请先关闭客户端。将用「${a.label}」替换系统目录的 ${authFile} 鉴权，保留配置、历史和直连默认值。原文件备份为 ${authFile}.miwu-previous，仅保留上一份。`,
                `Close the client first. Use ${a.label} in the system ${authFile}. Settings, history and direct defaults stay unchanged. Only the last backup (${authFile}.miwu-previous) is kept.`)}</p>
              <Button size="sm" variant="outline" disabled={busy || pending} onClick={() => {
                setConfirm("");
                void run({ action: "switch-auth", vendor, id: a.id, confirm: true });
              }}>{tr("确认切换", "Confirm switch")}</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm("")}>{tr("取消", "Cancel")}</Button>
            </div>}
            {authOnlyVendor ? <LoginQuota account={a} /> : <AccountMeters account={a} />}
          </div>;
        })}
        {direct && !authOnlyVendor && <details className="border-t px-3 py-2 text-muted-foreground">
          <summary className="cursor-pointer">{tr("在系统目录更换登录", "Change the system login")}</summary>
          <p className="my-2">{codex ? tr("Codex 可能先撤销原登录。取消授权也可能需要重新登录。", "Codex may revoke the original login even if you cancel.") :
            tr("保留系统目录，在官方 CLI 中重新授权。", "Reauthenticate in the official CLI using the system directory.")}</p>
          {codex && <p className="mb-2">{tr("同一用户切换工作区可能停止已加载的线程。先列出工作区，再用 workspace 命令预览。", "Changing workspace may stop loaded threads. List workspaces first and preview the switch.")} <code>{command} account workspaces codex</code> · <code>{command} account workspace codex &lt;id&gt;</code></p>}
          <Button size="sm" variant="outline" onClick={() => void run({ action:"check", vendor })}>{tr("检查系统设置", "Check system")}</Button>
          <Button size="sm" variant="ghost" onClick={() => void copy(command + " account login " + client)}>{tr("复制登录命令", "Copy login command")}</Button>
        </details>}
      </section>;
    })}
  </div>;
}
