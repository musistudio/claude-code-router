import { ThemeContext } from "@/theme/session";
import { Tooltip } from "@/components/ui/tooltip";
import { useContext, useEffect, useRef, useState } from "react";
import {
  ArrowLeft, Check, ChevronDown, ChevronRight, CircleAlert, Cloud, KeyRound, LoaderCircle, LogOut,
  RefreshCw, ShieldCheck, Ticket, UserRound, Wallet, X
} from "lucide-react";
import type { AppConfig } from "@miwu/core/contracts/app";
import type { CloudDashboard, CloudProblem, CloudProvider, CloudRequest, CloudUser } from "@miwu/core/contracts/cloud";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { cloudProvider, formatCloudAmount, useCloudLabel, type CloudPanelProps, type CloudRun } from "../shared/cloud";
import appIcon from "../../../../../../build/icon.png";
import githubIcon from "@/assets/cloud/github.svg";
import googleIcon from "@/assets/cloud/google.svg";
import { CloudSky } from "./cloud-sky";
import { CloudModels } from "./cloud-models";
import { CloudNetwork } from "./cloud-network";
import { CloudSync } from "./cloud-sync";

type CloudProps = {
  config: AppConfig;
  dirty: boolean;
  request: CloudRun;
  onBack?: () => void;
};
type CloudDialog = "account" | "redeem" | "sync" | "network";
const problems: Record<CloudProblem, [string, string]> = {
  mfaRequired: ["请输入动态验证码或恢复码。", "Enter your authenticator or recovery code."],
  upgrade: ["请升级 miwu Cloud 服务端并执行迁移后重试。", "Upgrade miwu Cloud and apply the database migrations first."],
  reauth: ["请退出并重新登录，5 分钟内再重置云端配置。", "Sign out and sign back in, then reset within five minutes."],
  oauthUnavailable: ["此登录方式尚未启用，请联系管理员。", "This sign-in method is not configured. Contact your administrator."],
  oauthFailed: ["授权失败，请重新登录。", "Authorization failed. Please try again."],
  oauthUnverified: ["已有账户的邮箱尚未验证，请联系管理员。", "Contact your administrator to verify your existing account."],
  oauthCancelled: ["已取消登录。", "Sign-in cancelled."],
  oauthTimeout: ["授权已超时，请重新登录。", "Authorization timed out. Please sign in again."],
  unavailable: ["无法连接 miwu Cloud，请检查服务地址和网络。", "Cannot reach miwu Cloud. Check the address and network."],
  expired: ["会话已过期或账户已切换，请重新登录。", "Session expired or account changed. Sign in again."],
  invalidLogin: ["登录失败，请重新授权。", "Sign-in failed. Please authorize again."],
  registration: ["无法创建账户。", "Could not create your account."],
  closed: ["管理员尚未开放注册。", "Registration is disabled by the administrator."],
  rateLimit: ["操作过于频繁，请稍后再试。", "Too many requests. Please try again later."],
  voucher: ["兑换失败，请检查充值码是否有效、已使用或币种不符。", "Check that the code is valid, unused and matches your account currency."],
  invalidKey: ["请输入以 ccre_ 开头的完整同步密钥。", "Enter the complete sync key starting with ccre_."],
  authentication: ["解密验证失败。请检查账户和同步密钥，配置未被修改。", "Authentication failed. Check the account and sync key. No changes made."],
  tooLarge: ["同步配置超过 2 MiB 上限。", "Settings exceed the 2 MiB limit."],
  unknownSnapshot: ["无法识别此配置快照，请检查客户端版本。", "Unsupported snapshot. Check your client version."],
  conflict: ["本地和云端版本有冲突。请选择保留哪一份配置。", "Changes conflict. Choose which configuration to keep."],
  rollback: ["云端版本缺失、回退或不一致，已停止同步。", "Remote revision is missing, older or inconsistent. Sync stopped."],
  missing: ["云端尚无配置。", "No cloud snapshot yet."],
  noBackup: ["此设备还没有备份。", "No backup on this device."],
  newDevice: ["此设备首次同步，请先从云端下载。", "This device is new. Download the cloud settings first."],
  staleConfig: ["配置已变化或尚未保存。请检查本机设置后重试。", "Settings changed or are still being saved. Review local settings and retry."],
  invalidModels: ["请选择 1 至 256 个在售模型。如目录已变化，请刷新。", "Select 1–256 listed models. Refresh if the catalog changed."],
  existingProvider: ["已有同名供应商，未覆盖。请在供应商页面检查 miwu-cloud。", "Existing provider preserved. Review miwu-cloud in Providers."],
  runtime: ["配置已经保存，网关应用失败。请检查配置并重启网关。", "Saved locally. Check settings and restart the gateway to apply."],
  busy: ["正在处理另一项云端操作，请稍后重试。", "Another cloud action is running. Try again shortly."],
  failed: ["操作未完成，请刷新后检查账户和配置。", "Action incomplete. Refresh and check your account and settings."]
};

export function CloudAvatarButton({ user, active, onClick, iconOnly = false }: {
  user?: CloudUser;
  active: boolean;
  onClick: () => void;
  iconOnly?: boolean;
}) {
  const l = useCloudLabel();
  const inRail = !!useContext(ThemeContext)?.iconSidebar && !iconOnly;
  const [failedImage, setFailedImage] = useState<string>();
  const label = user ? "miwu Cloud · " + user.email : l("登录 miwu Cloud", "Sign in to miwu Cloud");
  const name = user?.name?.trim() || user?.email.split("@")[0] || user?.email;
  const initials = Array.from(name ?? "").slice(0, 2).join("").toUpperCase();
  const button = (
    <Button
      unstyled
      type="button"
      title={inRail ? undefined : label}
      aria-label={label}
      aria-pressed={active}
      data-testid="cloud-avatar"
      onClick={onClick}
      className={cn(
        "app-no-drag flex min-w-0 cursor-pointer items-center text-muted-foreground outline-none transition-colors hover:bg-sidebar-active hover:text-foreground focus-visible:bg-sidebar-active focus-visible:text-foreground",
        iconOnly ? "absolute right-5 top-2 z-[90] size-8 justify-center rounded-full bg-secondary"
          : "h-9 w-full gap-2 rounded-md px-2.5 text-left text-[13px]",
        active && "bg-sidebar-active text-foreground"
      )}
    >
      <span className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full",
        iconOnly || inRail ? "size-8 text-xs" : "size-5 text-[9px]",
        user && "bg-primary font-medium text-primary-foreground"
      )}>
        {user?.avatar && failedImage !== user.avatar
          ? <img src={user.avatar} alt="" draggable={false} className="size-full object-cover" onError={() => setFailedImage(user.avatar)} />
          : user ? initials : <UserRound className="size-[18px]" aria-hidden />}
      </span>
      {!iconOnly && !inRail && <span className="truncate">{name || l("登录", "Sign in")}</span>}
    </Button>
  );
  return inRail ? (
    <Tooltip side="right" gap={16} className="w-full justify-center" content={label} contentClassName="sidebar-icon-tooltip">
      {button}
    </Tooltip>
  ) : button;
}

function CloudError({ problem }: { problem?: CloudProblem }) {
  const l = useCloudLabel();
  if (!problem) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/5 px-3 py-2 text-[13px] leading-5 text-destructive">
      <CircleAlert className="mt-0.5 size-4 shrink-0" />{l(...problems[problem])}
    </div>
  );
}

export function CloudView({ config, dirty, request, onBack }: CloudProps) {
  const l = useCloudLabel();
  const [state, setState] = useState<CloudDashboard>();
  const [action, setAction] = useState<CloudRequest["action"]>();
  const [problem, setProblem] = useState<CloudProblem>();
  const [message, setMessage] = useState("");
  const [dialog, setDialog] = useState<CloudDialog>();
  const [restored, setRestored] = useState(false);
  const offeredRestore = useRef<string>();
  const dialogBody = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const busy = !!action;

  function show(next?: CloudDialog) {
    setDialog(next);
    setProblem(undefined);
    setMessage("");
  }
  async function refresh() {
    const result = await request({ action: "status" });
    if (result.ok) {
      if (result.dashboard?.user?.uid !== state?.user?.uid) setDialog(undefined);
      setState(result.dashboard);
    } else {
      setProblem(result.error);
    }
    return result;
  }
  const run: CloudRun = async input => {
    if (pending.current) return { ok: false, error: "busy" };
    pending.current = true;
    setAction(input.action);
    setProblem(undefined);
    setMessage("");
    try {
      if (input.action === "status") return await refresh();
      const result = await request(input);
      if (input.action === "logout") return result;
      if (!result.ok) {
        if (result.error === "conflict") await refresh();
        setProblem(result.error);
        return result;
      }
      if (input.action === "keygen" || input.action === "networkPortal") return result;
      if (onBack && result.outcome === "pull") setRestored(true);
      if (input.action !== "revoke" && input.action !== "removeDevice" && input.action !== "networkStart" && input.action !== "networkStop") setDialog(undefined);
      const refreshed = await refresh();
      if (refreshed.ok) {
        const notices = {
          push: l("已加密上传", "Encrypted settings uploaded"),
          pull: l("已应用云端配置，原配置已备份", "Cloud settings applied. Local backup saved."),
          same: l("配置已是最新", "Already in sync"),
          restore: l("已恢复本地备份", "Local backup restored")
        };
        if (result.outcome) setMessage(notices[result.outcome]);
        else if (input.action === "redeem") setMessage(l("兑换成功", "Code redeemed"));
      }
      return result;
    } catch {
      setProblem("unavailable");
      return { ok: false, error: "unavailable" };
    } finally {
      setAction(undefined);
      pending.current = false;
    }
  };
  useEffect(() => {
    void run({ action: "status" });
  }, []);
  const newDevice = !!state?.sync?.revision && !state.sync.lastRevision;
  useEffect(() => {
    const uid = state?.user?.uid;
    if (!onBack || !uid || !newDevice || !config.configRevision || offeredRestore.current === uid) return;
    offeredRestore.current = uid;
    setDialog("sync");
  }, [onBack, state?.user?.uid, newDevice, config.configRevision]);
  useEffect(() => {
    // Let Dialog capture the trigger for focus restoration before focusing a field.
    dialogBody.current?.querySelector("input")?.focus();
  }, [dialog]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 3200);
    return () => window.clearTimeout(timer);
  }, [message]);

  const user = state?.user;
  const details = user && { state, uid: user.uid, run, busy, config, dirty };
  const headings = {
    network: l("设备组网", "Device network"),
    account: l("账户", "Account"), redeem: l("兑换充值码", "Redeem code"),
    sync: newDevice ? l("恢复云端配置", "Restore cloud settings") : l("配置同步", "Sync settings")
  };
  const back = onBack && <Button variant="ghost" disabled={busy} onClick={onBack} className="-ml-2 px-2">
    <ArrowLeft size={15} />{l("返回", "Back")}
  </Button>;
  const refreshButton = (
    <Button variant="ghost" size="icon" aria-label={l("刷新", "Refresh")} title={l("刷新", "Refresh")}
      disabled={busy} onClick={() => void run({ action: "status" })}>
      <RefreshCw size={15} className={action === "status" ? "animate-spin" : ""} />
    </Button>
  );
  return (
    <section className="mx-auto max-w-5xl pb-5" data-testid="cloud-view" aria-busy={busy}>
      {!details ? <>
        {back}
        <div className="flex min-h-64 items-center justify-center gap-2">
          {problem ? <><CloudError problem={problem} />{refreshButton}</> : <LoaderCircle className="size-5 animate-spin text-muted-foreground" />}
        </div>
      </> : <div key={user.uid} className="space-y-5">
        <header className="flex items-center gap-2">
          {back}
          <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground"><Cloud size={21} /></span>
          <h1 className="mr-auto whitespace-nowrap text-lg font-semibold tracking-tight">miwu Cloud</h1>
          {refreshButton}
          <Button variant="ghost" className="h-9 min-w-0 max-w-[40%] shrink gap-2 rounded-lg px-2.5"
            aria-label={headings.account} aria-haspopup="dialog" disabled={busy} onClick={() => show("account")}>
            <span className="truncate text-foreground">{user.email}</span><ChevronDown size={14} className="shrink-0" />
          </Button>
        </header>
        {!dialog && <CloudError problem={problem} />}
        {restored && onBack && <div className="flex items-center justify-between gap-3 rounded-xl bg-primary/10 px-4 py-3 text-sm">
          <span className="flex items-center gap-2"><Check className="size-4 text-primary" />{l("已恢复云端配置", "Cloud settings restored")}</span>
          <Button disabled={busy} onClick={onBack}>{l("完成", "Done")}<ChevronRight size={14} /></Button>
        </div>}
        {!config.configRevision && !dialog && <p role="alert" className="text-[13px] text-destructive">
          {l("无法读取本地配置。请检查配置存储并重启 miwu。", "Local settings unavailable. Check storage and restart miwu.")}
        </p>}
        <CloudSummary {...details} show={show} />
        {state.network && <Button variant="outline" disabled={busy} className="w-full justify-start rounded-xl" aria-haspopup="dialog" onClick={() => show("network")}>
          <Cloud size={16} />{headings.network}
          <span className="ml-auto truncate text-xs text-muted-foreground">
            {state.network.sharing ? l("本机正在共享", "Sharing this device") : l("在线设备", "Online devices") + " · " + state.network.devices.length}
          </span><ChevronRight size={14} />
        </Button>}
        <CloudModels {...details} key={config.configRevision} />
        {message && <div role="status" className="pointer-events-none fixed inset-x-0 bottom-6 z-50 mx-auto flex w-fit max-w-[90%] items-center gap-2 rounded-full bg-foreground px-4 py-2 text-[13px] text-background shadow-card-elevated">
          <Check size={15} />{message}
        </div>}
        {dialog && <Dialog onOpenChange={open => { if (!open && !busy) show(); }}>
          <DialogContent size={dialog === "redeem" ? "sm" : "lg"}>
            <DialogHeader>
              <DialogTitle>{headings[dialog]}</DialogTitle>
              <Button size="iconSm" variant="ghost" disabled={busy} aria-label={l("关闭", "Close")} onClick={() => show()}><X size={16} /></Button>
            </DialogHeader>
            <DialogBody ref={dialogBody} className="space-y-4 pb-5">
              <CloudError problem={problem} />
              {dialog === "network" && <CloudNetwork {...details} />}
              {dialog === "account" && <CloudAccount {...details} />}
              {dialog === "redeem" && <Redeem {...details} />}
              {dialog === "sync" && (state.sync ? <CloudSync {...details} sync={state.sync} /> :
                <p className="text-sm text-muted-foreground">{l("同步暂不可用", "Sync unavailable")}</p>)}
            </DialogBody>
          </DialogContent>
        </Dialog>}
      </div>}
    </section>
  );
}

export function CloudSignIn({ run, origin, onBack }: {
  run: CloudRun; origin?: string; onBack: () => void;
}) {
  const l = useCloudLabel();
  const [provider, setProvider] = useState<CloudProvider>();
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [problem, setProblem] = useState<CloudProblem>();
  const pending = useRef(false);
  const cancel = () => void run({ action: "cancelOAuth" });

  useEffect(() => () => { void run({ action: "cancelOAuth" }); }, [run]);
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.repeat) return;
      if (pending.current) void run({ action: "cancelOAuth" });
      else onBack();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [run, onBack]);

  async function signIn(id: CloudProvider) {
    if (pending.current) return;
    pending.current = true;
    setProblem(undefined);
    setProvider(id);
    try {
      const result = await run({ action: "oauth", provider: id });
      if (!result.ok) setProblem(result.error);
    } catch {
      setProblem("unavailable");
    } finally {
      pending.current = false;
      setProvider(undefined);
    }
  }

  async function verify() {
    if (pending.current || !code.trim()) return;
    pending.current = true;
    setVerifying(true);
    setCode("");
    try {
      const result = await run({ action: "verifyMfa", code: code.trim() });
      setProblem(result.ok ? undefined : result.error);
    } catch {
      setProblem("unavailable");
    } finally {
      pending.current = false;
      setVerifying(false);
    }
  }

  return (
    <main data-testid="cloud-view" className="relative isolate flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
      <CloudSky />
      <header className="relative flex h-12 shrink-0 items-center">
        <div className="app-drag absolute inset-y-0 left-0 w-[86px]" />
        <Button className="app-no-drag ml-[86px] h-8 gap-1.5 rounded-lg px-2.5 text-[13px] text-muted-foreground hover:bg-accent"
          variant="ghost" onClick={onBack}>
          <ArrowLeft size={16} />{l("返回", "Back")}
        </Button>
        <div className="app-drag h-full flex-1" />
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto px-6 pb-20 pt-6">
        <div className="mx-auto my-auto w-full max-w-[332px] text-center">
          <img src={appIcon} alt="" draggable={false} className="mx-auto size-20 object-contain" />
          <h1 className="mt-3 text-[28px] font-semibold leading-9 tracking-tight">
            {l("登录 miwu Cloud", "Sign in to miwu Cloud")}
          </h1>
          <p className="mb-7 mt-2 text-balance text-sm leading-6 text-muted-foreground">
            {l("登录后可订阅套餐，在多台设备间同步配置。", "Subscribe to a plan and sync your settings across devices.")}
          </p>
          {problem === "mfaRequired" ? (
            <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void verify(); }}>
              <label htmlFor="cloud-mfa">{l(...problems.mfaRequired)}</label>
              <Input id="cloud-mfa" type="password" autoComplete="one-time-code" maxLength={24}
                value={code} onChange={event => setCode(event.target.value)} disabled={verifying} />
              <Button type="submit" disabled={verifying || !code.trim()}>{l("验证登录", "Verify sign-in")}</Button>
              <Button type="button" variant="outline" disabled={verifying}
                onClick={() => { cancel(); setProblem(undefined); setCode(""); }}>{l("取消", "Cancel")}</Button>
            </form>
          ) : <div className="grid gap-3" aria-busy={!!provider}>
            {(["github", "google"] as const).map(id => {
              const brand = id === "github" ? "GitHub" : "Google";
              return (
                <Button key={id} unstyled disabled={!!provider} onClick={() => void signIn(id)}
                  className={cn("flex h-12 cursor-pointer items-center justify-center gap-3 rounded-xl border text-[15px] font-medium shadow-keycap transition hover:shadow-card-hover active:scale-(--ui-press-scale) focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring disabled:cursor-default",
                    id === "github" ? "border-white/10 bg-[#191d25] text-white hover:bg-[#2a303c]" : "border-[#d9dfe8] bg-white text-[#20242c] hover:bg-[#fbfcff]",
                    provider && provider !== id && "opacity-50")}>
                  {provider === id ? <LoaderCircle size={20} className="animate-spin" aria-hidden /> :
                    <img alt="" draggable={false} className={cn("size-5", id === "github" && "invert")} src={id === "github" ? githubIcon : googleIcon} />}
                  {l("使用 " + brand + " 登录", "Continue with " + brand)}
                </Button>
              );
            })}
          </div>}
          {origin &&
            <p className="mt-4 break-all text-xs text-muted-foreground">{origin}</p>}
          {provider && <div className="mt-4 flex items-center justify-center gap-2 text-[13px]">
            <span role="status">{l("请在浏览器中完成授权", "Finish in your browser")}</span>
            <Button variant="outline" size="sm" onClick={cancel}>{l("取消", "Cancel")}</Button>
          </div>}
          {problem && problem !== "mfaRequired" && <div className="mt-4 rounded-xl bg-card/90 text-left"><CloudError problem={problem} /></div>}
        </div>
      </div>
    </main>
  );
}

function CloudSummary({ state: { account, sync }, config, busy, show }: CloudPanelProps & { show: (dialog: CloudDialog) => void }) {
  const l = useCloudLabel();
  const updated = sync?.updatedAt && new Date(sync.updatedAt).toLocaleString(l("zh-CN", "en"), {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
  });
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,255px),1fr))] gap-4">
      <div className="relative flex min-h-32 flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-primary/15 bg-gradient-to-br from-card via-sky-50 to-blue-100 p-5 dark:via-sky-950/50 dark:to-blue-950">
        <svg aria-hidden className="pointer-events-none absolute bottom-0 right-0 h-full w-3/4 text-primary/15" viewBox="0 0 300 140" preserveAspectRatio="none" fill="none" stroke="currentColor">
          {Array.from({ length: 14 }, (_, i) => (
            <path key={i} d={`M-10 ${148 + i * 3} C120 ${155 - i * 6} 156 ${127 + i * 6} 217 ${79 + i * 3} S285 ${21 + i * 4} 315 ${21 + i * 4}`} />
          ))}
        </svg>
        <h2 className="relative flex items-center gap-2 text-[13px] font-medium"><Wallet className="text-primary" size={17} />{account?.sharedQuota ? l("个人可用余额", "Personal balance") : l("可用余额", "Available balance")}</h2>
        {account?.sharedQuota && <p className="relative my-2 text-xs" role="status">
          {l("模型费用由组织支付", "Billed to organization")} · {account.sharedQuota.name} · {account.sharedQuota.availableForRequests ? l("有可用额度", "Funded") : l("余额或额度不足，请联系管理员", "Insufficient funds or quota. Contact your admin.")}
        </p>}
        {account ? <div className="relative flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 break-all text-[30px] font-semibold leading-9 tracking-tight tabular-nums">
            {formatCloudAmount(account.available)} <span className="text-xs font-medium tracking-normal text-muted-foreground">{account.currency}</span>
          </div>
          <Button variant="outline" aria-haspopup="dialog" className="rounded-lg border-primary/20 bg-card text-primary hover:bg-card/80"
            disabled={busy} onClick={() => show("redeem")}><Ticket size={15} />{l("兑换充值码", "Redeem code")}</Button>
        </div> : <p className="text-sm text-muted-foreground">{l("余额暂不可用", "Balance unavailable")}</p>}
      </div>
      <div className="flex min-h-32 flex-col justify-between gap-4 rounded-2xl border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[13px] font-medium"><Cloud className="text-primary" size={18} />{l("配置同步", "Settings sync")}</h2>
          <span className="flex items-center gap-1 text-xs text-success">
            <ShieldCheck size={14} />{l("端到端加密", "End-to-end encrypted")}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-medium">
            {!sync ? l("同步暂不可用", "Sync unavailable") : !sync.revision ? l("尚未上传", "No cloud backup") :
              l("云端版本 ", "Cloud revision ") + sync.revision}
            {updated && <p className="mt-0.5 text-xs font-normal text-muted-foreground">{updated}</p>}
          </div>
          <Button variant="outline" aria-haspopup="dialog" disabled={busy || !sync || !config.configRevision} className="rounded-lg bg-card" onClick={() => show("sync")}>
            {sync?.revision ? l("同步", "Sync") : l("设置同步", "Set up sync")}<ChevronRight size={14} />
          </Button>
        </div>
      </div>
    </div>
  );
}

function Redeem({ state, uid, run, busy }: CloudPanelProps) {
  const l = useCloudLabel();
  const [code, setCode] = useState("");
  return (
    <form className="space-y-5" onSubmit={event => {
      event.preventDefault();
      void run({ action: "redeem", uid, code: code.trim() });
    }}>
      {state.account?.sharedQuota && <p className="text-sm text-warning">{l("兑换仅充入个人钱包，不会增加组织的推理额度。当前付款组织", "Vouchers only credit your personal wallet. Inference is billed to")} · {state.account.sharedQuota.name}</p>}
      <Input type="password" aria-label={l("充值码", "Voucher")} autoComplete="off" className="h-10 rounded-lg" value={code}
        disabled={busy} placeholder={l("输入充值码", "Enter code") + " · " + state.account?.currency} maxLength={64} onChange={e => setCode(e.target.value)} />
      <Button className="h-9 w-full rounded-lg" disabled={busy || !code.trim()} type="submit">
        {busy && <LoaderCircle className="size-4 animate-spin" />}{l("兑换", "Redeem")}
      </Button>
    </form>
  );
}

function CloudAccount({ state, uid, config, busy, run }: CloudPanelProps) {
  const l = useCloudLabel();
  const { keyId } = cloudProvider(config);
  const [revokeId, setRevokeId] = useState("");
  const { account, keys, user, devices } = state;
  const [removeId, setRemoveId] = useState("");
  return <>
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1 break-all">
        <p className="text-sm font-medium">{user?.email}</p>
        <p className="mt-1 text-xs text-muted-foreground">{state.origin}</p>
      </div>
      <Button variant="outline" disabled={busy} onClick={() => void run({ action: "logout", uid })}><LogOut size={14} />{l("退出登录", "Sign out")}</Button>
    </div>
    {account && <div className="flex flex-wrap gap-x-5 gap-y-1 rounded-lg bg-muted/60 px-3 py-2 text-xs tabular-nums">
      <span>{l("总余额", "Total")} {formatCloudAmount(account.balance)} {account.currency}</span>
      <span>{l("冻结", "Held")} {formatCloudAmount(account.held)} {account.currency}</span>
    </div>}
    {!!devices?.length && <section className="space-y-2">
      <h3 className="text-[13px] font-medium">{l("登录设备", "Devices")}</h3>
      {devices.map(device => <div key={device.id} className="flex flex-wrap items-center gap-2 text-xs">
        <div className="min-w-0 flex-1 break-all">{device.name} · {device.id.slice(0, 8)}
          <div className="text-muted-foreground">{new Date(device.lastSeenAt).toLocaleString()} · {device.keyCount} {l("把密钥", "keys")}</div>
        </div>
        {device.current ? l("本机", "This device") : removeId === device.id ? <div className="flex flex-wrap items-center gap-2">
          <span className="text-destructive">{l("下线设备并撤销其关联的云端密钥？", "Sign out and revoke its linked Cloud keys?")}</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setRemoveId("")}>{l("取消", "Cancel")}</Button>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void run({action:"removeDevice",uid,id:device.id})}>{l("确认下线", "Confirm sign-out")}</Button>
        </div> : <Button size="sm" variant="outline" disabled={busy} onClick={() => setRemoveId(device.id)}>{l("下线", "Sign out device")}</Button>}
      </div>)}
      <p className="text-xs text-muted-foreground">{l("旧版共享密钥和第三方凭据需另行撤销。", "Revoke legacy shared keys and third-party credentials separately.")}</p>
    </section>}
    {keys?.length ? <section className="space-y-2">
      <h3 className="flex items-center gap-2 text-[13px] font-medium"><KeyRound size={14} />{l("模型密钥", "Model keys")}</h3>
      <div className="divide-y divide-border">
        {keys.map(key => <div key={key.id} className="flex flex-wrap items-center gap-2 py-2 text-xs">
          <span className="min-w-0 flex-1 truncate" title={key.name}>#{key.id} · {key.name}</span>
          {keyId === key.id && devices?.some(d => d.current && d.id === key.deviceId) && <span className="text-primary">{l("本机", "This device")}</span>}
          {revokeId === key.id ? <div className="flex w-full flex-wrap items-center gap-2">
            <span className="mr-auto text-destructive">{l("所有使用此密钥的设备将失去访问权限。", "All devices using this key will lose access.")}</span>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setRevokeId("")}>{l("取消", "Cancel")}</Button>
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => void run({ action: "revoke", uid, id: key.id })}>
              {l("确认撤销", "Confirm revocation")}
            </Button>
          </div> : <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRevokeId(key.id)}>{l("撤销", "Revoke")}</Button>}
        </div>)}
      </div>
    </section> : !keys && account && <p className="text-xs text-muted-foreground">{l("密钥列表暂不可用", "Keys unavailable")}</p>}
  </>;
}
