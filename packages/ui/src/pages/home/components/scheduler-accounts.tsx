import { Select } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { AccountExit, AccountProxyPanel, AccountProxyProvider, useProxyRevision } from "./account-proxy";
import { AccountFolderPicker, FolderQuota } from "./account-folder";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AccountQuota, SchedulerAccount, SchedulerAccountRequest, SchedulerAccountResult } from "@miwu/core/contracts/app";
import type { SchedulerAccountGroup } from "@miwu/core/contracts/account-scheduler";
import { AgentLogo, agentSelectOption, Button, Input, Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle, X, copyTextToClipboard, profileAgentLabel } from "../shared/index";
import { useResolvedAppLanguage } from "../shared/i18n";
import type { AccountSelection } from "./scheduler-pool";

type Props = {
  groups?: SchedulerAccountGroup[];
  renderLimits?: (account: SchedulerAccount) => ReactNode;
  renderGroups?: (vendor: SchedulerAccount["vendor"], selection: AccountSelection, busy: boolean) => ReactNode;
  authOnlyVendor?: SchedulerAccount["vendor"];
  selected: string[];
  change?: (selection: AccountSelection, vendor: SchedulerAccount["vendor"]) => void;
};

const clients: SchedulerAccount["vendor"][] = ["codex", "claude-code"];
const clientOptions = clients.map(agent => agentSelectOption(agent));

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
  }, [account.id, account.vendor, account.snapshot?.updatedAt, account.proxy?.nodeId]);
  return <div className="mt-2">
    {quota?.state === "unavailable" && account.snapshot?.meters.length
      ? <AccountMeters account={account} /> : <FolderQuota quota={quota} />}
  </div>;
}

export function SchedulerAccounts(props: Props) {
  return props.authOnlyVendor ? <AccountList {...props} /> :
    <AccountProxyProvider><AccountList {...props} /></AccountProxyProvider>;
}

function AccountList({ selected, change, authOnlyVendor, renderLimits, renderGroups, groups }: Props) {
  const proxyRevision = useProxyRevision();
  const loadedRevision = useRef(proxyRevision);
  const zh = useResolvedAppLanguage() === "zh";
  const tr = (a: string, b: string) => zh ? a : b;
  const [data, setData] = useState<SchedulerAccountResult>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [check, setCheck] = useState<SchedulerAccountResult["check"]>();
  const direct = !change;
  const [clientVendor, setClientVendor] = useState<SchedulerAccount["vendor"]>("codex");
  const vendors = authOnlyVendor ? [authOnlyVendor] : direct ? clients : [clientVendor];
  const command = data?.shellCommand || "miwu";
  async function copy(text: string) {
    try { await copyTextToClipboard(text); setNotice(tr("已复制命令，请在本机终端运行。", "Command copied. Run it in your local shell.")); }
    catch { setError(text); }
  }
  const [alias, setAlias] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState("");
  const sequence = useRef(0);
  const pending = direct && data?.login?.state === "pending";
  const messages: Record<string, string> = {
    pool_changed: tr("文件或目录已变化，请刷新后重新选择。", "The folder or file changed. Refresh and select it again."),
    subscription_required: tr("请选择订阅账号文件。", "Choose a subscription account file."),
    proxy_assignment_required: tr("请先为账号分配代理节点。", "Assign a proxy node to this account first."),
    file_auth_required: tr("此账号未使用文件存储，请通过官方客户端切换登录。", "This account requires sign-in through the native client."),
    unsafe_auth_path: tr("无法安全替换鉴权文件，请检查文件类型和权限。", "Check the credential file type and permissions."),
    use_account_manager: tr("当前目录是独立账号目录，请改用系统目录。", "Select the native system directory instead of an isolated login."),
    account_busy: tr("该账号正在使用中，请稍后重试。", "Account in use. Try again later."),
    reset_first: tr("请先为此客户端选择跟随系统。", "Select Follow system before signing out."),
    account_missing: tr("找不到已保存的登录，请重新选择。", "Saved login unavailable. Choose another."),
    route_conflict: tr("发现路由覆盖。请检查连接设置。", "Routing overrides found. Check connection settings."),
    selection_changed: tr("其他窗口更改了默认账号，请刷新后重试。", "Selection changed elsewhere. Refresh and try again."),
    reauth: direct ? tr("请先重新登录该账号。", "Sign in to this account again.") :
      tr("账号文件已失效，请检查凭据。", "Account file expired. Check the credentials."),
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
      if (request.action === "logout" || result.login?.state === "done" && data?.login?.state === "pending")
        window.dispatchEvent(new Event("miwu-members-changed"));
      if (request.action === "import-account" && result.imported && change) {
        const { id, existing } = result.imported;
        change({ accounts: result.accounts, models: result.codexModels ?? [],
          selected: selected.includes(id) ? selected : [...selected, id] }, request.vendor);
        window.dispatchEvent(new Event("miwu-members-changed"));
        setNotice(existing ? tr("已勾选现有账号，未覆盖凭据。", "Existing account selected. Credentials unchanged.") :
          tr("账号已导入并勾选，保存设置后参与调度。", "Account imported and selected. Save settings to start scheduling."));
      }
      if (request.action === "login") setAlias("");
      if (result.check) setCheck(result.check);
      if (request.action === "switch-auth") window.dispatchEvent(new Event("miwu-login-switched"));
      if (request.action === "switch-auth") setNotice(tr("系统鉴权已更新，直连默认账号未变。", "System login updated. Direct defaults are unchanged."));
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
    if (!data || authOnlyVendor || loadedRevision.current !== proxyRevision) reload();
    loadedRevision.current = proxyRevision;
    const timer = window.setInterval(reload, pending ? 1200 : 10000);
    if (authOnlyVendor) window.addEventListener("miwu-folder-switched", reload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("miwu-folder-switched", reload);
    };
  }, [busy, pending, authOnlyVendor, proxyRevision]);
  const status = {
    ready: tr("已登录", "Signed in"), limited: tr("限流中", "Limited"), reauth: direct ? tr("需重新登录", "Sign in again") : tr("凭据已失效", "Credentials expired"),
    unavailable: tr("查询失败", "Check failed"), login: tr("登录中", "Signing in")
  };
  return <div className="space-y-3">
    {authOnlyVendor ? <p className="text-xs leading-5 text-muted-foreground">
      {tr("手动切换登录账号时，仅更新系统目录中的", "Manually switching the login updates only")}{" "}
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
          return <Button unstyled type="button" className="mt-1 flex w-full justify-between rounded bg-muted px-2 py-1 text-foreground" key={s} onClick={() => void copy(line)}>
            <code>{line}</code><span>{tr("复制", "Copy")}</span></Button>;
        })}
      </details>
    </> : <div className="flex items-center gap-3">
      <strong>{tr("客户端", "Client")}</strong>
      <Select aria-label={tr("客户端", "Client")} className="flex-1" value={clientVendor} disabled={busy} options={clientOptions}
        onValueChange={value => { setClientVendor(value === "codex" ? "codex" : "claude-code"); setNotice(""); setError(""); }} />
    </div>}
    {direct && <div className="flex flex-wrap items-center gap-2">
      <Input className="max-w-48" placeholder={tr("备注名（可选）", "Optional nickname")} maxLength={64} value={alias} onChange={e => setAlias(e.target.value)} />
      {vendors.map(vendor => <Button key={vendor} disabled={busy || pending} variant="outline"
        onClick={() => void run({ action: "login", vendor, label: alias, directOnly: direct })}>
        <span aria-hidden="true"><AgentLogo agent={vendor} className="size-4" /></span>
        {tr("添加 ", "Add ")}{profileAgentLabel(vendor)}</Button>)}
    </div>}
    {pending && <div role="status" className="flex items-center justify-between rounded-md bg-muted p-2">
      {tr("等待浏览器授权，完成后此处会自动更新。", "Finish signing in in your browser. This list updates automatically.")}
      <Button variant="ghost" onClick={() => void run({ action: "cancel", id: data!.login!.id })}>{tr("取消登录", "Cancel sign-in")}</Button></div>}
    {notice && <p role="status" className="rounded-md bg-muted px-3 py-2">{notice}</p>}
    {check && <p role="status" className="rounded-md border px-3 py-2">
      {check.conflicts.length ? tr("发现覆盖项，请保留组织策略并检查来源。", "Review overrides and retain managed policy.") + " " + check.conflicts.join(", ") :
        tr("所查目录未发现路由覆盖。启动时还会检查项目和参数。", "No routing override found in this home. Projects and flags are checked at launch.")}
    </p>}
    {(error || (direct && data?.login?.error)) && <p role="status" className="text-xs">{error || messages[data!.login!.error!]}</p>}
    {vendors.map(vendor => {
      const codex = vendor === "codex";
      const rows = data?.accounts.filter(a => a.vendor === vendor) ?? [];
      const group = groups?.find(g => g.active && g.vendor === vendor);
      const current = data?.direct?.defaults[vendor];
      const fileAuth = data?.fileAuthVendors?.includes(vendor);
      const authFile = codex ? "auth.json" : ".credentials.json";
      const client = codex ? "codex" : "claude";
      const revision = data?.direct?.revision ?? 0;
      return <div key={vendor} className="space-y-3">
        {!direct && <>
          {data && (!data.canPickAccountFolder
            ? <p className="text-muted-foreground">{tr("请在桌面端选择账号文件夹。这里可以管理已导入的账号和代理池。", "Choose an account folder in the desktop app. You can manage imported accounts and proxies here.")}</p>
            : fileAuth ? <AccountFolderPicker vendor={vendor} schedule={{ busy, select: file =>
                void run({ action: "import-account", vendor, id: file.id, name: file.name, confirm: true }) }} />
              : <p className="text-muted-foreground">{tr("当前系统不支持此客户端的文件凭据，可管理已有账号。", "This system does not support file credentials for this client. Existing accounts remain available.")}</p>)}
          <AccountProxyPanel vendor={vendor} scheduling />
          {data && renderGroups?.(vendor, { accounts: data.accounts, models: data.codexModels ?? [], selected }, busy)}
        </>}
        <section className="rounded-lg border">
        <div className="flex items-center gap-2 bg-muted/30 px-3 py-2">
          <div className="flex-1">
            {authOnlyVendor ? <strong>{tr("浏览器授权账号", "Browser logins")}</strong> : direct ? <div className="flex flex-wrap items-center gap-2">
              <strong className="text-sm">{codex ? "Codex" : "Claude Code"}</strong>
              <span className="mr-auto text-muted-foreground">{current ? rows.find(a => a.id === current)?.label || tr("登录不可用", "Unavailable") : tr("跟随系统", "Follow system")}</span>
              <Button size="sm" variant="ghost" disabled={!current || busy} onClick={() => void run({ action: "reset", vendor, revision })}>{tr("跟随系统", "Follow system")}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run({ action: "check", vendor, id: current })}>{tr("检查连接设置", "Check settings")}</Button>
            </div> : <>
            <div className="font-medium">{codex ? "Codex" : "Claude Code"} · {rows.filter(a => selected.includes(a.id)).length}/{rows.length}</div>
            </>}
          </div>
        </div>
        {direct && !authOnlyVendor && <div className="px-3 py-2"><AccountProxyPanel vendor={vendor} /></div>}
        {!direct && (!group || !rows.length) && <p className="border-t px-3 py-2 text-muted-foreground">{rows.length
          ? tr("勾选并保存后参与调度，限制留空时沿用默认值。", "Select accounts and save to schedule them. Blank limits use defaults.")
          : tr("暂无已导入的账号。", "No imported accounts.")}</p>}
        {!direct && !codex && <div className="space-y-1 border-t px-3 py-2 text-muted-foreground">
          <p>{tr("仅限本机 Claude Code。请只勾选可以共享会话、文件内容和工具结果的账号。",
            "Local Claude Code only. Choose accounts authorized to receive the conversation, files and tool results.")}</p>
          {rows.filter(a => selected.includes(a.id)).length === 1 &&
            <p className="text-warning">{tr("再勾选一个账号即可在限流时自动切换。", "Select another account to enable automatic failover.")}</p>}
        </div>}
        {authOnlyVendor && data && !fileAuth && <p role="alert" className="border-t px-3 py-2">
          {tr("当前服务不支持切换此客户端的登录账号，请检查服务版本和凭据存储方式。", "Check the service version and credential store. Switching is unavailable.")}
        </p>}
        {authOnlyVendor && fileAuth && !rows.length && <p className="border-t px-3 py-3 text-muted-foreground">
          {tr("暂无浏览器授权账号。", "Add an account and complete sign-in in your browser.")}
        </p>}
        {rows.map(a => {
          const checked = selected.includes(a.id);
          return <div key={a.id} className="border-t px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              {change && <label className="flex items-center gap-1">
                <Checkbox checked={checked} aria-label={tr("调度 ", "Schedule ") + a.label}
                  disabled={busy} onChange={e => change({ accounts: data!.accounts, models: data?.codexModels ?? [],
                    selected: e.target.checked ? [...selected, a.id] : selected.filter(id => id !== a.id) }, vendor)} />
                {checked && group?.strategy === "priority" ? <span className="font-mono text-muted-foreground">#{group.members.indexOf(a.id) + 1}</span> : tr("调度", "Use")}
              </label>}
              <span className="max-w-52 truncate font-medium" title={a.label}>{a.label}</span>
              {authOnlyVendor && a.email && a.email !== a.label && <span className="truncate text-muted-foreground">{a.email}</span>}
              {authOnlyVendor && a.current && <span className="font-medium text-success">{tr("当前使用", "In use")}</span>}
              <span className={"mr-auto " + (a.state === "ready" ? "text-muted-foreground" : "text-warning")}>{status[a.state]}</span>
              {direct && <>
                {checked && <span className="text-muted-foreground">{tr("已加入调度池", "In gateway pool")}</span>}
                {fileAuth && <Button size="sm" variant="outline" disabled={busy || pending || a.state === "reauth" || a.current}
                  onClick={() => setConfirm("auth:" + a.id)}>{tr("切换账号", "Switch account")}</Button>}
              </>}
              {direct && !authOnlyVendor && <>
                {a.id === current ? <span className="font-medium text-primary">{tr("✓ 直连默认", "✓ Default")}</span> :
                  <Button size="sm" variant="outline" disabled={busy || pending} onClick={() => void run({ action: "use", id: a.id, vendor, revision })}>{tr("设为默认", "Set default")}</Button>}
                <Button size="sm" variant="outline" disabled={busy || pending} onClick={() => data?.shellCommand
                  ? void run({ action: "direct", vendor, id: a.id })
                  : void copy(command + " account run " + client + " --account " + a.id)}>
                  {data?.shellCommand ? tr("本次使用 ↗", "Use once ↗") : tr("复制启动命令", "Copy launch command")}</Button>
              </>}
              {direct && !authOnlyVendor && !codex && <Button variant="ghost" disabled={busy || pending}
                title={tr("在官方 Claude Code 中打开 /usage", "Open /usage in Claude Code")}
                onClick={() => {
                  if (data?.shellCommand) void run({ action: "direct", vendor, id: a.id, usage: true });
                  else void copy(command + " account run claude --account " + a.id + " -- /usage");
                }}>{direct && !data?.shellCommand ? tr("复制查额度命令", "Copy usage command") : tr("查额度 ↗", "Usage ↗")}</Button>}
              <Button variant="ghost" disabled={busy || pending} onClick={() => void run({ action: "refresh", id: a.id })}>
                {codex ? tr("查额度", "Check quota") : tr("同步状态", "Sync status")}</Button>
              {direct && <Button variant="ghost" disabled={busy || pending} onClick={() => void run({ action: "login", vendor, id: a.id, directOnly: true })}>{tr("重新登录", "Sign in again")}</Button>}
              {direct && !authOnlyVendor && !checked && a.id !== current && <Button variant="ghost" disabled={busy || pending} onClick={() => {
                if (confirm === a.id) { setConfirm(""); void run({ action: "logout", id: a.id }); }
                else setConfirm(a.id);
              }}>{confirm === a.id ? tr("确认退出", "Confirm logout") : tr("退出", "Sign out")}</Button>}
            </div>
            {direct && fileAuth && confirm === "auth:" + a.id && <div className="mt-2 space-y-2 rounded-md bg-muted p-2">
              <p>{vendor === "codex"
                ? tr("跟随系统登录的 Codex 号池会话将用新账号继续对话，请确认可以共享当前上下文。指定组的会话不受影响。", "Codex sessions following the system login will share context with the new account. Named groups are unaffected.")
                : tr("立即切换会中断所有号池交互终端的任务，请先保存工作。", "Switching now interrupts tasks in all interactive pool terminals. Save your work first.")}</p>
              <p>{tr(`将用「${a.label}」替换系统目录的 ${authFile} 鉴权，保留配置、历史和直连默认值。原文件备份为 ${authFile}.miwu-previous，仅保留上一份。`,
                `Use ${a.label} in the system ${authFile}. Settings, history and direct defaults stay unchanged. Only the last backup (${authFile}.miwu-previous) is kept.`)}</p>
              <Button size="sm" variant="outline" disabled={busy || pending} onClick={() => {
                setConfirm("");
                void run({ action: "switch-auth", vendor, id: a.id, confirm: true });
              }}>{tr("确认切换", "Confirm switch")}</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm("")}>{tr("取消", "Cancel")}</Button>
            </div>}
            {checked && renderLimits?.(a)}
            <AccountExit vendor={vendor} id={a.id} label={a.label} assignment={a.proxy} />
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
        </section>
      </div>;
    })}
  </div>;
}
