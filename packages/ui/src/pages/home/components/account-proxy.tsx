import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { PackageOpen, Plus, Trash2 } from "lucide-react";
import type { AccountProxyAssignment, AccountProxyChange, AccountProxySettings, SchedulerVendor } from "@miwu/core/contracts/app";
import { Button, Input } from "../shared/index";
import { useResolvedAppLanguage } from "../shared/i18n";

type Pool = AccountProxySettings["pools"][number];
type Action = AccountProxyChange | { action: "proxy-launch"; vendor: SchedulerVendor };
type Context = {
  settings?: AccountProxySettings;
  busy: boolean;
  error?: string;
  change: (request: Action) => Promise<boolean>;
};
const Proxies = createContext<Context | undefined>(undefined);

export function useProxyRevision() {
  return useContext(Proxies)?.settings?.revision ?? 0;
}

export function AccountProxyProvider({ children }: { children: ReactNode }) {
  const zh = useResolvedAppLanguage() === "zh";
  const [settings, setSettings] = useState<AccountProxySettings>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  async function change(request: Action | { action: "proxy-list" }) {
    setBusy(true);
    setError("");
    try {
      const result = await window.miwu!.manageSchedulerAccounts(request);
      if (request.action !== "proxy-launch") {
        if (!result.proxies) throw Error();
        setSettings(result.proxies);
        if (request.action !== "proxy-list")
          window.dispatchEvent(new CustomEvent("miwu-proxies-changed", { detail: result.proxies }));
      }
      return true;
    } catch (e) {
      const messages: Record<string, string> = zh ? {
        invalid_proxy_name: "请输入不重复的代理池名称。",
        invalid_proxy_url: "请检查代理地址、端口与认证格式，仅支持 HTTP 或 HTTPS。",
        invalid_proxy_ip: "出口 IP 请填写有效的 IPv4 或 IPv6 地址，或留空。",
        invalid_proxy_size: "最多 32 个代理池，每池 1 至 256 个节点。",
        duplicate_proxy: "代理地址重复，请检查节点。",
        proxy_in_use: "请先解除号池和网关账号组的绑定。",
        proxy_exclusive: "独占节点已分配给其他账号，请先解除原分配。",
        proxy_assignment_required: "此池只有独占节点，请先为账号手动分配节点。",
        pool_proxy_required: "请先切换到号池中的账号。",
        proxy_changed: "代理设置已变化，请重新打开面板后再试。",
        pool_changed: "账号文件已变化，请刷新号池。"
      } : {
        invalid_proxy_name: "Enter a unique pool name.",
        invalid_proxy_url: "Check the proxy URL, port and credentials. Use HTTP or HTTPS.",
        invalid_proxy_ip: "Enter a valid IPv4 or IPv6 address, or leave the IP blank.",
        invalid_proxy_size: "Use up to 32 pools with 1–256 nodes each.",
        duplicate_proxy: "Duplicate proxy address.",
        proxy_in_use: "Unbind this pool from all clients and gateway groups first.",
        proxy_exclusive: "This exclusive node already has an owner. Unpin that account first.",
        proxy_assignment_required: "All nodes are exclusive. Assign a node to this account first.",
        pool_proxy_required: "Switch to an account in this pool first.",
        proxy_changed: "Proxy settings changed. Reopen the panel.",
        pool_changed: "Account file changed. Refresh the folder."
      };
      const key = Object.keys(messages).find(code => String(e).includes(code));
      setError(key ? messages[key] : zh ? "无法操作代理池，请检查本机服务。" : "Cannot access the proxy pool. Check the local service.");
      return false;
    } finally { setBusy(false); }
  }
  useEffect(() => { void change({ action: "proxy-list" }); }, []);
  return <Proxies.Provider value={{ settings, change, busy, error }}>{children}</Proxies.Provider>;
}

type Draft = { id?: string; address?: string; authenticated?: boolean; url: string; ip: string; verify?: boolean; exclusive?: boolean };

function PoolEditor({ pool, vendor, close }: { pool?: Pool; vendor: SchedulerVendor; close: () => void }) {
  const zh = useResolvedAppLanguage() === "zh";
  const { settings, change, busy } = useContext(Proxies)!;
  const [name, setName] = useState(pool?.name ?? "");
  const blank = () => ({ url: "", ip: "" });
  const [nodes, setNodes] = useState<Draft[]>(() => pool?.nodes.map(n => ({ ...n, url: "", ip: n.ip ?? "" })) ?? [blank()]);
  const [checking, setChecking] = useState<number>();
  const [checkResult, setCheckResult] = useState("");
  const [showUrl, setShowUrl] = useState(false);
  const [confirm, setConfirm] = useState<"delete" | "replace">();
  const revision = settings!.revision;
  const bound = pool && Object.values(settings!.bindings).includes(pool.id);
  function edit(i: number, patch: Partial<Draft>) {
    setNodes(nodes.map((n, j) => i === j ? { ...n, ...patch } : n));
    setConfirm(undefined);
    setCheckResult("");
  }
  async function check(node: Draft, i: number) {
    setChecking(i);
    setCheckResult("");
    try {
      const { exitIp } = await window.miwu!.manageSchedulerAccounts({
        action: "proxy-check", revision, nodeId: node.id, url: node.url.trim() || undefined
      });
      if (!exitIp) throw Error();
      if (node.ip && node.ip !== exitIp) {
        setCheckResult(zh ? `出口 IP 已变化，预期 ${node.ip}，检测到 ${exitIp}。已保留原值。` :
          `Exit IP changed from ${node.ip} to ${exitIp}. The expected value is unchanged.`);
      } else {
        edit(i, { ip: exitIp });
        setCheckResult(zh ? `节点 #${i + 1} 的出口为 ${exitIp}，保存后生效。` : `Node #${i + 1} uses ${exitIp}. Save to keep this IP.`);
      }
    } catch {
      setCheckResult(zh ? "检测失败，请检查代理地址、认证信息和网络。" : "Check failed. Verify the address, credentials and network.");
    } finally { setChecking(undefined); }
  }
  async function save() {
    const removed = pool?.nodes.some(n => !nodes.some(row => row.id === n.id));
    const reserved = nodes.some(n => n.exclusive && !pool?.nodes.find(prev => prev.id === n.id)?.exclusive);
    if (confirm !== "replace" && ((bound && (removed || reserved || nodes.some(n => n.id && n.url.trim()))) ||
        (!pool && settings!.bindings[vendor]))) {
      setConfirm("replace");
      return;
    }
    const ok = await change({ action: "proxy-save", vendor, revision, id: pool?.id, name,
      nodes: nodes.map(n => ({ id: n.id, url: n.url.trim() || undefined, ip: n.ip.trim() || undefined,
        verify: !!n.verify && !!n.ip.trim(), exclusive: !!n.exclusive })) });
    if (ok) close();
  }
  async function remove() {
    if (confirm !== "delete") { setConfirm("delete"); return; }
    if (await change({ action: "proxy-delete", vendor, revision, id: pool!.id })) close();
  }
  return <fieldset disabled={busy || checking !== undefined} className="min-w-0 space-y-2 border-t pt-2.5">
    <Input aria-label={zh ? "代理池名称" : "Pool name"} placeholder={zh ? "代理池名称" : "Pool name"}
      value={name} maxLength={64} onChange={e => setName(e.target.value)} />
    <p className="leading-5 text-muted-foreground">{zh
      ? "支持 IP:端口 或 http(s)://用户:密码@主机:端口，可按行粘贴多个节点。出口 IP 用于标识节点，实际地址由代理提供。"
      : "Paste one host:port or http(s)://user:password@host:port per line. The optional IP labels the exit provided by the proxy."}</p>
    <div className="max-h-56 space-y-1.5 overflow-y-auto">
      {nodes.map((node, i) => <div key={node.id ?? i} className="grid grid-cols-[minmax(0,1fr)_minmax(6rem,27%)_auto_auto] items-center gap-1.5">
        <Input aria-label={(zh ? "代理地址 " : "Proxy URL ") + (i + 1)} type={showUrl ? "text" : "password"} autoComplete="new-password"
          placeholder={node.address ? node.address + (node.authenticated ? zh ? " · 已认证" : " · Auth" : "") : "http://127.0.0.1:7890"}
          onPaste={event => {
            const lines = event.clipboardData.getData("text").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            if (lines.length < 2) return;
            event.preventDefault();
            if (nodes.length - 1 + lines.length > 256) {
              setCheckResult(zh ? "每个代理池最多 256 个节点。" : "Limit of 256 nodes per pool.");
              return;
            }
            const pasted = lines.map((url, j) => ({ ...(j ? blank() : node), url, ip: "" }));
            setNodes([...nodes.slice(0, i), ...pasted, ...nodes.slice(i + 1)]);
            setCheckResult("");
            setConfirm(undefined);
          }}
          value={node.url} onChange={e => edit(i, { url: e.target.value, ...(node.url || node.id ? { ip: "" } : {}) })} />
        <Input aria-label={(zh ? "出口 IP " : "Exit IP ") + (i + 1)} placeholder={zh ? "出口 IP（可选）" : "Exit IP (optional)"}
          value={node.ip} onChange={e => edit(i, { ip: e.target.value })} />
        <Button type="button" variant="outline" size="sm" disabled={!node.id && !node.url.trim()}
          onClick={() => void check(node, i)}>{checking === i ? "…" : zh ? "检测 IP" : "Check IP"}</Button>
        <Button type="button" variant="ghost" size="iconSm" disabled={nodes.length === 1} aria-label={(zh ? "移除节点 " : "Remove node ") + (i + 1)}
          onClick={() => { setNodes(nodes.filter((_, j) => j !== i)); setConfirm(undefined); setCheckResult(""); }}><Trash2 className="size-3.5" /></Button>
        <label className="col-span-4 flex items-center gap-1.5">
          <Checkbox checked={!!node.exclusive} onChange={e => edit(i, { exclusive: e.target.checked })} />
          {zh ? "独占节点，只允许手动分配给一个账号" : "Exclusive node. Pin to one account manually."}
        </label>
        {node.ip && <label className="col-span-4 flex items-center gap-1.5">
          <Checkbox checked={!!node.verify} onChange={e => edit(i, { verify: e.target.checked })} />
          {zh ? "自动通过 Cloudflare 核对出口，检测异常时阻止模型转发" : "Check the exit via Cloudflare and block model forwarding on failure"}
        </label>}
      </div>)}
    </div>
    {checkResult && <p role="status" className="break-words">{checkResult}</p>}
    <div className="flex items-center justify-between gap-2">
      <Button variant="outline" type="button" size="sm" disabled={nodes.length >= 256}
        onClick={() => setNodes([...nodes, blank()])}><Plus className="size-3.5" />{zh ? "添加节点" : "Add node"}</Button>
      <label className="flex items-center gap-1.5 text-muted-foreground">
        <Checkbox checked={showUrl} onChange={e => setShowUrl(e.target.checked)} />
        {zh ? "显示输入的地址" : "Show typed URLs"}
      </label>
    </div>
    <p className="leading-5 text-muted-foreground">{zh
      ? "手动检测或启用自动核对时通过此代理访问 Cloudflare，不发送账号信息。自动核对结果缓存 60 秒。编辑时地址留空保留原认证。"
      : "Manual and opt-in checks use Cloudflare without account details. Automatic checks are cached for 60 seconds. Leave the URL blank to keep credentials."}</p>
    {confirm && <p role="alert" className="text-warning">{confirm === "delete"
      ? (zh ? "确认删除这个代理池及其节点？" : "Delete this pool and all its nodes?")
      : pool ? (zh ? "修改将影响所有绑定此池的客户端。移除节点或设为独占会清除原自动分配，没有共享节点时需要手动分配。" : "Changes affect all bound clients. Removing or reserving a node clears automatic assignments. Pin accounts manually if no shared nodes remain.")
        : (zh ? "新建并绑定会清除当前号池的固定分配。" : "Creating and binding a pool clears this client’s existing assignments.")}</p>}
    <div className="flex flex-wrap justify-end gap-1.5">
      {pool && !bound && <Button type="button" variant="ghost" size="sm" className="mr-auto text-destructive" onClick={() => void remove()}>
        {confirm === "delete" ? zh ? "确认删除" : "Confirm deletion" : zh ? "删除代理池" : "Delete pool"}</Button>}
      <Button variant="ghost" type="button" size="sm" onClick={close}>{zh ? "取消" : "Cancel"}</Button>
      <Button type="button" size="sm" disabled={!name.trim() || nodes.some(n => !n.id && !n.url.trim())} onClick={() => void save()}>
        {confirm === "replace" ? zh ? "确认保存" : "Confirm save" : pool ? zh ? "保存修改" : "Save changes" : zh ? "保存并绑定" : "Save and bind"}</Button>
    </div>
  </fieldset>;
}

export function AccountProxyPanel({ vendor, desktop, scheduling }: { vendor: SchedulerVendor; desktop?: boolean; scheduling?: boolean }) {
  const zh = useResolvedAppLanguage() === "zh";
  const context = useContext(Proxies);
  const [editing, setEditing] = useState<string>();
  const [next, setNext] = useState<string>();
  const settings = context?.settings;
  const selected = settings?.bindings[vendor] ?? "";
  const pools = settings?.pools ?? [];
  const pool = pools.find(p => p.id === selected);
  const manage = zh ? "管理代理池" : "Manage proxy pools";
  const title = zh ? "代理池" : "Proxy pool";
  async function bind(id: string) {
    if (await context!.change({ action: "proxy-bind", vendor, revision: settings!.revision, poolId: id || null })) setNext(undefined);
  }
  return <section className="space-y-2 rounded-lg border p-3 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <PackageOpen aria-hidden="true" className="size-4 text-muted-foreground" /><strong>{title}</strong>
      <Select aria-label={title} value={selected} className="flex-1" disabled={!settings || context?.busy || editing !== undefined}
        onValueChange={value => selected ? setNext(value) : void bind(value)}>
        <option value="">{zh ? "未绑定 · 沿用原网络设置" : "Unbound · Existing network settings"}</option>
        {pools.map(p => <option key={p.id} value={p.id}>{p.name} · {p.nodes.length} {zh ? "个节点" : "nodes"}</option>)}
      </Select>
      <Button type="button" variant="outline" size="sm" disabled={!settings || context?.busy || next !== undefined}
        onClick={() => setEditing(editing === undefined ? selected || pools[0]?.id || "" : undefined)}>
        {editing !== undefined ? zh ? "收起" : "Close" : pools.length ? manage : zh ? "新建代理池" : "New proxy pool"}</Button>
    </div>
    {context?.error && <p role="alert" className="text-destructive">{context.error}</p>}
    {next !== undefined && <div className="space-y-1">
      <p>{next
        ? zh ? `绑定「${pools.find(p => p.id === next)?.name}」将清除原固定分配，确认继续？` : `Bind to ${pools.find(p => p.id === next)?.name} and clear existing assignments?`
        : zh ? "解绑会清除固定分配，已通过代理启动的 CLI 将暂停联网，直到重新绑定。确认解绑？" : "Unbinding clears assignments and pauses network access for active proxied CLI sessions until you bind a pool again. Continue?"}</p>
      <Button type="button" size="sm" disabled={context?.busy} onClick={() => void bind(next)}>{zh ? "确认" : "Confirm"}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setNext(undefined)}>{zh ? "取消" : "Cancel"}</Button>
    </div>}
    {editing !== undefined && settings && <>
      {!!pools.length && <Select className="w-full" value={editing} aria-label={manage}
        onValueChange={setEditing} disabled={context?.busy}>
        <option value="">{zh ? "＋ 新建代理池" : "＋ New proxy pool"}</option>
        {pools.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select>}
      <PoolEditor key={editing} pool={pools.find(p => p.id === editing)} vendor={vendor} close={() => setEditing(undefined)} />
    </>}
    {pool && editing === undefined && <>
      {vendor === "codex" && <p className="text-muted-foreground">{zh ? "固定的是节点。轮换代理的实际出口可能变化。" : "Pinning selects a node. Rotating proxies may change IP."}</p>}
      <p className="leading-5 text-muted-foreground">{scheduling
        ? zh ? "可为每个账号固定出口节点。代理设置与切换账号共用，保存后立即生效。" : "Pin an exit for each account. Proxy changes also apply to account switching and take effect immediately."
        : vendor === "codex"
        ? zh ? "可为单个账号固定节点。使用号池启动后，切号时当前回复保留原线路，下一次请求使用新账号和对应代理，并携带对话上下文。"
          : "Pin a node per account. In pool sessions active responses keep their route. The next request uses the new account and proxy and includes conversation context."
        : zh ? "可为单个账号固定出口 IP。自动切号会等待号池 CLI 退出。手动确认切号会结束当前任务，在原终端用新账号和对应代理打开新会话。只改节点会断开旧连接。"
        : "Pin an exit per account. Automatic switches wait for pool CLIs to exit. Confirming a manual switch ends active tasks and starts a fresh session with the new login and proxy in the same terminal. Node edits close existing connections."}</p>
      {desktop === true && <Button type="button" size="sm" variant="outline" disabled={context?.busy}
        onClick={() => void context!.change({ action: "proxy-launch", vendor })}>
        {zh ? "通过代理启动当前账号 ↗" : "Launch current login via proxy ↗"}</Button>}
      {desktop === false && <code>miwu account run {vendor === "codex" ? "codex" : "claude"} --pool</code>}
    </>}
  </section>;
}

export function AccountExit({ vendor, id, fileName, label, assignment }: {
  vendor: SchedulerVendor; id: string; fileName?: string; label: string; assignment?: AccountProxyAssignment;
}) {
  const zh = useResolvedAppLanguage() === "zh";
  const context = useContext(Proxies);
  const settings = context?.settings;
  const pool = settings?.pools.find(p => p.id === settings.bindings[vendor]);
  if (!context || !settings || !pool) return null;
  const node = pool.nodes.find(n => n.id === assignment?.nodeId);
  const title = zh ? "出口 IP" : "Exit IP";
  return <label className="flex items-center gap-2 pt-1 text-xs text-muted-foreground">
    {title}
    <Select className="max-w-[80%] text-foreground" disabled={context.busy} aria-label={title + " · " + label}
      value={assignment?.pinned ? assignment.nodeId : ""}
      onValueChange={value => void context.change({ action: "proxy-assign", vendor, id, fileName, revision: settings.revision, nodeId: value || null })}>
      <option value="">{zh ? "自动分配" : "Automatic"}{node && !assignment?.pinned ? " · " + (node.ip || node.address) : ""}</option>
      {pool.nodes.map((n, i) => <option key={n.id} value={n.id}>{n.exclusive ? zh ? "独占" : "Exclusive" : zh ? "固定" : "Pin"} #{i + 1} · {n.ip ? n.ip + " · " : ""}{n.address}</option>)}
    </Select>
    {!assignment && pool.nodes.every(n => n.exclusive) && <span className="text-destructive">{zh ? "请手动分配" : "Pin required"}</span>}
  </label>;
}
