import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft, Check, ChevronRight, CircleAlert, Cloud, CreditCard, KeyRound, LoaderCircle,
  LogOut, Share2, ShieldCheck, Wallet, X
} from "lucide-react";
import type { AppConfig } from "@miwu/core/contracts/app";
import type { CloudDashboard, CloudProblem, CloudProvider, CloudRequest } from "@miwu/core/contracts/cloud";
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
import { CloudStripe } from "./cloud-stripe";

type CloudProps = {
  config: AppConfig;
  dirty: boolean;
  request: CloudRun;
  userId?: string;
  onBack?: () => void;
  openAccountDialog?: boolean;
  onAccountDialogOpened?: () => void;
};
type CloudDialog = "account" | "stripe" | "sync" | "network";
const problems: Record<CloudProblem, [string, string]> = {
  invalidShare: ["请检查所选模型、共享限制和受邀邮箱。对方需有可用的 Cloud 账号。", "Check your selected models, sharing limits and recipient emails. Each recipient needs an active Cloud account."],
  invalidInvitation: ["请确认分享仍在线，分享码和登录账号正确。", "Check that the share is online and the code and account are correct."],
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
  invalidKey: ["请输入以 miwue_ 开头的完整同步密钥。", "Enter the complete sync key starting with miwue_."],
  payment: ["无法确认 Stripe 订单，请刷新账户或在云端控制台核对订单。", "Could not confirm the Stripe order. Refresh your account or check the order in the Cloud console."],
  paymentAmount: ["金额超出 Stripe 支付限制，请调整充值金额。", "Adjust the amount to meet Stripe's payment limits."],
  paymentRetry: ["Stripe 暂时不可用，请稍后核对原订单，避免重复支付。", "Stripe is temporarily unavailable. Check the original order before paying again."],
  paymentSupport: ["Stripe 无法处理该订单，请联系 Cloud 管理员核对。", "Stripe could not process the order. Contact your Cloud administrator."],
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

export { CloudAvatarButton } from "./cloud-avatar";

let cachedDashboard: CloudDashboard | undefined;

function CloudError({ problem }: { problem?: CloudProblem }) {
  const l = useCloudLabel();
  if (!problem) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/5 px-3 py-2 text-[13px] leading-5 text-destructive">
      <CircleAlert className="mt-0.5 size-4 shrink-0" />{l(...problems[problem])}
    </div>
  );
}

export function CloudView({ config, dirty, request, userId, onBack, openAccountDialog, onAccountDialogOpened }: CloudProps) {
  const l = useCloudLabel();
  const [state, setState] = useState<CloudDashboard | undefined>(() =>
    userId && cachedDashboard?.user?.uid === userId ? cachedDashboard : undefined
  );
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
      cachedDashboard = result.dashboard?.user ? result.dashboard : undefined;
      setState(result.dashboard);
    } else {
      if (result.error === "expired") cachedDashboard = undefined;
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
      if (input.action === "logout") {
        cachedDashboard = undefined;
        return result;
      }
      if (!result.ok) {
        if (result.error === "conflict") await refresh();
        setProblem(result.error);
        return result;
      }
      if (input.action === "keygen" || input.action === "networkPortal" || input.action === "networkInvite" || input.action === "networkMarket") return result;
      if (input.action === "stripeCheckout" || input.action === "stripeStatus") {
        if (result.order?.status === "PAID") {
          setDialog(undefined);
          setMessage(l("Stripe 充值已到账", "Stripe top-up credited"));
          await refresh();
        }
        return result;
      }
      if (onBack && result.outcome === "pull") setRestored(true);
      if (input.action !== "revoke" && input.action !== "removeDevice" && !input.action.startsWith("network")) setDialog(undefined);
      const refreshed = await refresh();
      if (refreshed.ok && result.outcome) {
        const notices = {
          push: l("已加密上传", "Encrypted settings uploaded"),
          pull: l("已应用云端配置，原配置已备份", "Cloud settings applied. Local backup saved."),
          same: l("配置已是最新", "Already in sync"),
          restore: l("已恢复本地备份", "Local backup restored")
        };
        setMessage(notices[result.outcome]);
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
    if (!openAccountDialog || !state?.user) return;
    show("account");
    onAccountDialogOpened?.();
  }, [openAccountDialog, state?.user, onAccountDialogOpened]);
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
    account: l("账户与设备", "Account & devices"),
    network: l("共享 Token", "Shared Token"),
    stripe: l("Stripe 充值", "Top up with Stripe"),
    sync: newDevice ? l("恢复云端配置", "Restore cloud settings") : l("配置同步", "Sync settings")
  };
  return (
    <section className="mx-auto max-w-5xl pb-5" data-testid="cloud-view" aria-busy={busy}>
      {!details ? (
        <div className="flex min-h-64 items-center justify-center gap-2">
          {problem ? <CloudError problem={problem} /> : <LoaderCircle className="size-5 animate-spin text-muted-foreground" />}
        </div>
      ) : <div key={user.uid} className="space-y-5">
        {!dialog && <CloudError problem={problem} />}
        {restored && onBack && <div className="flex items-center justify-between gap-3 rounded-xl bg-primary/10 px-4 py-3 text-sm">
          <span className="flex items-center gap-2"><Check className="size-4 text-primary" />{l("已恢复云端配置", "Cloud settings restored")}</span>
          <Button disabled={busy} onClick={onBack}>{l("完成", "Done")}<ChevronRight size={14} /></Button>
        </div>}
        {!config.configRevision && !dialog && <p role="alert" className="text-[13px] text-destructive">
          {l("无法读取本地配置。请检查配置存储并重启 miwu。", "Local settings unavailable. Check storage and restart miwu.")}
        </p>}
        <CloudSummary {...details} show={show} />
        <CloudModels {...details} key={config.configRevision} />
        {message && <div role="status" className="pointer-events-none fixed inset-x-0 bottom-6 z-50 mx-auto flex w-fit max-w-[90%] items-center gap-2 rounded-full bg-foreground px-4 py-2 text-[13px] text-background shadow-card-elevated">
          <Check size={15} />{message}
        </div>}
        {dialog && <Dialog onOpenChange={open => { if (!open && !busy) show(); }}>
          <DialogContent size={dialog === "stripe" ? "sm" : "lg"}>
            <DialogHeader>
              <DialogTitle>{headings[dialog]}</DialogTitle>
              <Button size="iconSm" variant="ghost" disabled={busy} aria-label={l("关闭", "Close")} onClick={() => show()}><X size={16} /></Button>
            </DialogHeader>
            <DialogBody ref={dialogBody} className="space-y-4 pb-5">
              <CloudError problem={problem} />
              {dialog === "account" && <CloudAccount {...details} />}
              {dialog === "network" && <CloudNetwork {...details} />}
              {dialog === "stripe" && <CloudStripe {...details} />}
              {dialog === "sync" && (state.sync ? <CloudSync {...details} sync={state.sync} /> :
                <p className="text-sm text-muted-foreground">{l("同步暂不可用", "Sync unavailable")}</p>)}
            </DialogBody>
          </DialogContent>
        </Dialog>}
      </div>}
    </section>
  );
}

export function CloudSignIn({ run, onBack }: {
  run: CloudRun; onBack: () => void;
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
            {l("登录后可在多台设备间同步配置", "Sign in to sync your settings across devices.")}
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

export function CloudSummary({ state: { account, sync, stripe, network }, config, busy, show }: CloudPanelProps & { show: (dialog: CloudDialog) => void }) {
  const l = useCloudLabel();
  const updated = sync?.updatedAt && new Date(sync.updatedAt).toLocaleString(l("zh-CN", "en"), {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
  });
  return (
    <div className={cn("grid grid-cols-1 gap-4", network ? "md:grid-cols-3" : "md:grid-cols-2")}>
      <div className="relative flex min-h-32 min-w-0 flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-sky-200/80 bg-gradient-to-br from-card via-sky-50/90 to-blue-100/85 p-5 dark:border-sky-800/50 dark:via-sky-950/45 dark:to-blue-950/85">
        <svg aria-hidden className="pointer-events-none absolute bottom-0 right-0 h-full w-3/4 text-sky-500/15 dark:text-sky-400/15" viewBox="0 0 300 140" preserveAspectRatio="none" fill="none" stroke="currentColor">
          {Array.from({ length: 14 }, (_, i) => (
            <path key={i} d={`M-10 ${148 + i * 3} C120 ${155 - i * 6} 156 ${127 + i * 6} 217 ${79 + i * 3} S285 ${21 + i * 4} 315 ${21 + i * 4}`} />
          ))}
        </svg>
        <h2 className="relative flex items-center gap-2 text-[13px] font-medium">
          <Wallet className="text-sky-600 dark:text-sky-400" size={17} />
          {account?.sharedQuota ? l("个人可用余额", "Personal balance") : l("可用余额", "Available balance")}
        </h2>
        {account?.sharedQuota && <p className="relative my-2 text-xs" role="status">
          {l("模型费用由组织支付", "Billed to organization")} · {account.sharedQuota.name} · {account.sharedQuota.availableForRequests ? l("有可用额度", "Funded") : l("余额或额度不足，请联系管理员", "Insufficient funds or quota. Contact your admin.")}
        </p>}
        {account ? <div className="relative flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 break-all text-[28px] font-semibold leading-9 tracking-tight tabular-nums">
            {formatCloudAmount(account.available)} <span className="text-xs font-medium tracking-normal text-muted-foreground">{account.currency}</span>
          </div>
          {stripe && !account.sharedQuota && <Button aria-haspopup="dialog" className="rounded-lg" disabled={busy} onClick={() => show("stripe")}>
            <CreditCard size={15} />{l("Stripe 充值", "Top up with Stripe")}
          </Button>}
        </div> : <p className="relative text-sm text-muted-foreground">{l("余额暂不可用", "Balance unavailable")}</p>}
      </div>
      <div className="relative flex min-h-32 min-w-0 flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-emerald-200/80 bg-gradient-to-br from-card via-emerald-50/85 to-teal-100/80 p-5 dark:border-emerald-800/50 dark:via-emerald-950/40 dark:to-teal-950/80">
        <svg aria-hidden className="pointer-events-none absolute bottom-0 right-0 h-full w-3/4 text-emerald-600/15 dark:text-emerald-400/15" viewBox="0 0 240 140" preserveAspectRatio="none" fill="none" stroke="currentColor">
          {[32, 54, 76, 98, 120].map((r, i) => (
            <circle key={r} cx="218" cy="126" r={r} strokeWidth={1.1} strokeDasharray={i % 2 ? "5 5" : undefined} />
          ))}
        </svg>
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[13px] font-medium">
            <Cloud className="text-emerald-600 dark:text-emerald-400" size={18} />
            {l("配置同步", "Settings sync")}
          </h2>
          <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
            <ShieldCheck size={14} />{l("端到端加密", "End-to-end encrypted")}
          </span>
        </div>
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 text-sm font-medium">
            {!sync ? l("同步暂不可用", "Sync unavailable") : !sync.revision ? l("尚未上传", "No cloud backup") :
              l("云端版本 ", "Cloud revision ") + sync.revision}
            {updated && <p className="mt-0.5 text-xs font-normal text-muted-foreground">{updated}</p>}
          </div>
          <Button variant="outline" aria-haspopup="dialog" disabled={busy || !sync || !config.configRevision} className="rounded-lg bg-card/85 hover:bg-card" onClick={() => show("sync")}>
            {sync?.revision ? l("同步", "Sync") : l("设置同步", "Set up sync")}<ChevronRight size={14} />
          </Button>
        </div>
      </div>
      {network && <div className="relative flex min-h-32 min-w-0 flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-violet-200/80 bg-gradient-to-br from-card via-violet-50/85 to-indigo-100/80 p-5 dark:border-violet-800/50 dark:via-violet-950/40 dark:to-indigo-950/80">
        <svg aria-hidden className="pointer-events-none absolute bottom-0 right-0 h-full w-3/4 text-violet-600/15 dark:text-violet-400/15" viewBox="0 0 240 140" preserveAspectRatio="none" fill="none" stroke="currentColor">
          <path d="M96 132 L144 92 L202 108 L234 52 M144 92 L176 42 L234 52 M122 140 L176 42 M144 92 L190 136" strokeWidth="1.2" />
          {[
            [96, 132, 3.5], [144, 92, 4.5], [202, 108, 4], [234, 52, 4.5], [176, 42, 3.5], [190, 136, 3]
          ].map(([cx, cy, r], i) => (
            <circle key={i} cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />
          ))}
        </svg>
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[13px] font-medium">
            <Share2 className="text-violet-600 dark:text-violet-400" size={17} />
            {l("共享 Token", "Shared Token")}
          </h2>
          {network.sharing && <span className="flex items-center gap-1.5 text-xs font-medium text-violet-700 dark:text-violet-300">
            <span className="size-1.5 rounded-full bg-violet-500" />
            {l("共享中", "Sharing")}
          </span>}
        </div>
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 text-sm font-medium">
            {network.sharing ? l("本机正在共享", "Sharing this device") : l("在线设备", "Online devices") + " · " + network.devices.length}
            {!!network.received?.length && <p className="mt-0.5 text-xs font-normal text-muted-foreground">
              {l("已接收共享 · ", "Received · ") + network.received.length}
            </p>}
          </div>
          <Button variant="outline" aria-haspopup="dialog" disabled={busy} className="rounded-lg bg-card/85 hover:bg-card" onClick={() => show("network")}>
            {network.sharing ? l("管理共享", "Manage") : l("开始共享", "Share")}<ChevronRight size={14} />
          </Button>
        </div>
      </div>}
    </div>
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
      </div>
      <Button variant="outline" disabled={busy} onClick={() => void run({ action: "logout", uid })}><LogOut size={14} />{l("退出登录", "Sign out")}</Button>
    </div>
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

