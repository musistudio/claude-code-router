import { useEffect, useState } from "react";
import { Check, ChevronDown, CloudDownload, CloudUpload, Copy, Eye, EyeOff, KeyRound, RefreshCw, RotateCcw, ShieldCheck } from "lucide-react";
import type { CloudSyncMode, CloudSyncStatus } from "@ccr/core/contracts/cloud";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { copyTextToClipboard } from "../shared/api-keys";
import { useCloudLabel, type CloudPanelProps } from "../shared/cloud";

export function CloudSync({ sync, uid, run, busy, config, dirty }: CloudPanelProps & { sync: CloudSyncStatus }) {
  const l = useCloudLabel();
  const [key, setKey] = useState("");
  const [reveal, setReveal] = useState(false);
  const [generated, setGenerated] = useState(false);
  const [stored, setStored] = useState(false);
  const [copied, setCopied] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [confirm, setConfirm] = useState<CloudSyncMode>();
  const [resetRevision, setResetRevision] = useState<number>();
  const hasCloud = sync.revision > 0;
  const newDevice = hasCloud && !sync.lastRevision;
  const [enterKey, setEnterKey] = useState(hasCloud);
  const disabled = busy || dirty || !config.configRevision || !key.trim() || (generated && !stored);
  useEffect(() => {
    setConfirm(undefined);
    setConflict(false);
    setKey("");
    setGenerated(false);
    setStored(false);
  }, [uid, config.configRevision]);
  async function generate() {
    const result = await run({ action: "keygen", uid });
    if (result.ok && result.generatedKey) {
      setKey(result.generatedKey);
      setGenerated(true);
      setStored(false);
      setCopied(false);
      setConflict(false);
      if (hasCloud) {
        setResetRevision(sync.revision);
        setConfirm("reset");
      }
      setEnterKey(true);
    }
  }
  async function apply(mode: CloudSyncMode) {
    setConfirm(undefined);
    const result = await run({ action: "sync", uid, key: key.trim(), mode, configRevision: config.configRevision!,
      expectedRevision: mode === "reset" ? resetRevision : undefined, replace: conflict && (mode === "push" || mode === "pull") });
    if (!result.ok && mode === "reset") {
      setKey("");
      setStored(false);
      setGenerated(false);
    } else if (!result.ok && result.error === "conflict") setConflict(true);
  }
  const label = {
    pull: conflict ? l("保留云端版本", "Keep cloud version") : l("下载配置", "Download"),
    push: conflict ? l("保留本地版本", "Keep local version") : l("上传配置", "Upload"),
    restore: l("恢复本地备份", "Restore local backup"),
    reset: l("重置云端配置", "Reset cloud settings"),
    sync: l("立即同步", "Sync now")
  };
  const primary = newDevice ? "pull" : hasCloud ? "sync" : "push";
  const PrimaryIcon = newDevice ? CloudDownload : hasCloud ? RefreshCw : CloudUpload;
  const scope = (
    <details className="group rounded-lg bg-muted/50 px-3 py-2.5">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-[13px]">
        <ShieldCheck size={16} className="text-emerald-600 dark:text-emerald-400" />
        {l("端到端加密", "End-to-end encrypted")}
        <span className="ml-auto text-xs text-muted-foreground">{l("同步范围", "What's synced")}</span>
        <ChevronDown className="text-muted-foreground group-open:rotate-180" size={14} />
      </summary>
      <p className="pt-2 text-xs leading-5 text-muted-foreground">
        {l("在本机用 AES-256-GCM 加密供应商及凭据、路由、首选供应商、超时和虚拟模型。端口、插件、会话和同步密钥留在本机。CCR Cloud 模型密钥按设备单独签发。",
          "Providers and credentials, routing, preferred provider, timeout and virtual models are encrypted on device with AES-256-GCM. Ports, plugins, sessions and sync keys stay local. CCR Cloud model keys are issued separately per device.")}
      </p>
    </details>
  );
  if (!hasCloud && !enterKey) return <>
    {scope}
    <p className="text-[13px] leading-5">{l("首次上传需要同步密钥。请妥善保存，丢失后无法找回。", "Save your sync key before the first upload. Lost keys cannot be recovered.")}</p>
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="ghost" disabled={busy} onClick={() => setEnterKey(true)}>{l("已有密钥", "Use existing key")}</Button>
      <Button disabled={busy} onClick={() => void generate()}><KeyRound size={15} />{l("生成密钥", "Generate key")}</Button>
    </div>
  </>;
  return <>
    {scope}
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="cloud-sync-key" className="text-[13px] font-medium">{l("同步密钥", "Sync key")}</label>
        {generated && <Button size="sm" variant="outline" onClick={async () => {
          try { await copyTextToClipboard(key); setCopied(true); } catch { setReveal(true); }
        }}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? l("已复制", "Copied") : l("复制密钥", "Copy key")}</Button>}
        {!hasCloud && !generated && !key && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void generate()}>
          {l("生成密钥", "Generate key")}
        </Button>}
      </div>
      <div className="relative">
        <Input id="cloud-sync-key" autoComplete="off" spellCheck={false} className="h-10 rounded-lg pr-10 font-mono text-xs"
          type={reveal ? "text" : "password"} placeholder="ccre_…" maxLength={64} value={key} readOnly={generated} disabled={busy}
          onChange={e => { setKey(e.target.value); setConfirm(undefined); setConflict(false); }} />
        <Button size="icon" className="absolute right-1 top-1" variant="ghost" disabled={!key} aria-label={reveal ? l("隐藏密钥", "Hide key") : l("显示密钥", "Show key")}
          onClick={() => setReveal(!reveal)}>{reveal ? <EyeOff size={15} /> : <Eye size={15} />}</Button>
      </div>
      {generated && <label className="flex cursor-pointer items-center gap-2 pt-2 text-[13px]">
        <Checkbox checked={stored} disabled={busy} onCheckedChange={setStored} />{l("我已安全保存密钥，知道丢失后无法找回", "I saved my key and understand it cannot be recovered")}
      </label>}
    </div>
    {dirty && <p className="text-xs text-muted-foreground">{l("请先保存本地配置", "Save local changes first")}</p>}
    {confirm ? <div className="space-y-3">
      <p className="rounded-lg bg-amber-500/10 p-3 text-[13px] leading-5">{confirm === "reset" ? l("将用本机设置和新密钥永久替换云端配置。旧版本无法找回，其他设备需要新密钥。请在重新登录后 5 分钟内操作。", "Replace the cloud copy permanently with local settings and a new key. Other devices will need the new key. Sign in again within five minutes before resetting.")
        : confirm === "push"
        ? l("用本机配置替换云端版本？云端只保留最新版本。", "Replace cloud settings? Only the latest revision is kept.")
        : confirm === "restore" ? l("用上次下载前的备份覆盖本机配置？", "Replace local settings with the backup from your last download?")
        : l("用云端配置替换本机配置？原配置会先在本机加密备份。", "Replace local settings? An encrypted backup will be saved on this device first.")}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={() => { if (confirm === "reset") { setKey(""); setGenerated(false); setStored(false); } setConfirm(undefined); }}>{l("取消", "Cancel")}</Button>
        <Button disabled={disabled} onClick={() => void apply(confirm)}>{l("确认", "Confirm")} · {label[confirm]}</Button>
      </div>
    </div> : conflict ? <div className="flex flex-wrap justify-end gap-2">
      <Button variant="outline" disabled={disabled} onClick={() => setConfirm("pull")}><CloudDownload size={15} />{label.pull}</Button>
      <Button variant="outline" disabled={disabled} onClick={() => setConfirm("push")}><CloudUpload size={15} />{label.push}</Button>
    </div> : <>
      <Button className="h-9 w-full rounded-lg" disabled={disabled}
        onClick={() => primary === "pull" ? setConfirm("pull") : void apply(primary)}>
        <PrimaryIcon size={15} />{label[primary]}
      </Button>
      {(hasCloud || sync.hasBackup) && <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground">
          {l("更多操作", "More actions")}<ChevronDown className="group-open:rotate-180" size={14} />
        </summary>
        <div className="mt-3 flex flex-wrap gap-2">
          {hasCloud && !newDevice && <Button variant="outline" disabled={disabled} onClick={() => setConfirm("pull")}><CloudDownload size={15} />{label.pull}</Button>}
          {hasCloud && <Button variant="outline" disabled={disabled} onClick={() => setConfirm("push")}><CloudUpload size={15} />{label.push}</Button>}
          {hasCloud && <Button variant="outline" className="text-destructive" disabled={busy || dirty} onClick={() => void generate()}>{l("丢失密钥？重置云端配置", "Lost your key? Reset cloud settings")}</Button>}
          {sync.hasBackup && <Button variant="outline" disabled={disabled} onClick={() => setConfirm("restore")}><RotateCcw size={14} />{label.restore}</Button>}
        </div>
      </details>}
    </>}
  </>;
}
