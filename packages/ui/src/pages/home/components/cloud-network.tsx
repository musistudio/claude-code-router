import { Checkbox } from "@/components/ui/checkbox";
import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, RefreshCw } from "lucide-react";
import { type NetworkInvitation, type NetworkPolicy, validNetworkLimit, validNetworkPolicy } from "@miwu/core/contracts/cloud";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { copyTextToClipboard } from "../shared/api-keys";
import { useCloudLabel, type CloudPanelProps } from "../shared/cloud";

function Invitation({ invitation, byLink }: { invitation: NetworkInvitation; byLink: boolean }) {
  const l = useCloudLabel();
  const [copied, setCopied] = useState<string>();
  const [manual, setManual] = useState<string>();
  return <div className="space-y-2 rounded-lg bg-muted p-3 text-xs">
    <p>{byLink ? l("通过分享链接即可加入（受用户数限制），停止共享后失效。", "Users can join with this link within the user limit until sharing stops.") : l("仅指定账号可使用此分享码，停止共享后失效。", "Only invited accounts can redeem this code while sharing is active.")}</p>
    <code className="block select-all break-all">{byLink ? invitation.link : invitation.code}</code>
    <div className="flex flex-wrap gap-2">
      {(byLink ? ["link", "code"] as const : ["code"] as const).map(key => <Button key={key} variant="outline" size="sm" onClick={async () => {
        try { await copyTextToClipboard(invitation[key]); setCopied(key); setManual(undefined); }
        catch { setManual(invitation[key]); }
      }}>
        {copied === key ? <Check size={13}/> : <Copy size={13}/>}
        {key === "link" ? l("复制分享链接", "Copy link") : l("复制分享码", "Copy code")}
      </Button>)}
    </div>
    {manual && <code className="block select-all break-all">{manual}</code>}
  </div>;
}

function parseLimit(value: string) {
  if (!value) return undefined;
  return /^\d+$/.test(value) ? Number(value) : NaN;
}

function StartSharing({ config, dirty, busy, uid, run, onInvite }: CloudPanelProps & {onInvite: (value?: NetworkInvitation) => void}) {
  const l = useCloudLabel();
  const [selected, setSelected] = useState<string[]>([]);
  const [visibility, setVisibility] = useState<"private" | "invite" | "link">("private");
  const [emails, setEmails] = useState("");
  const [maxUsers, setMaxUsers] = useState("");
  const [concurrency, setConcurrency] = useState("");
  const [requests, setRequests] = useState("");
  const [perUser,setPerUser] = useState("");
  const [output, setOutput] = useState("");
  const models = new Set(config.Providers.filter(p => p.enabled !== false && !["miwu-cloud", "ccr-cloud"].includes(p.name.toLowerCase()))
    .flatMap(p => p.models.filter(m => m !== "*").map(m => p.name + "/" + m)));
  const checked = new Set(selected);
  const allSelected = selected.length === models.size && selected.every(name => models.has(name));
  const policy: NetworkPolicy = {
    visibility,
    recipients: visibility === "invite" ? emails.trim().split(/[,，;；\s]+/).filter(Boolean) : undefined,
    maxUsers: visibility === "link" ? parseLimit(maxUsers) : undefined,
    maxConcurrency: parseLimit(concurrency),
    maxRequests: parseLimit(requests),
    maxRequestsPerUser:parseLimit(perUser),
    maxOutputTokens: parseLimit(output)
  };
  const valid = validNetworkPolicy(policy) && selected.length > 0 && selected.every(name => models.has(name));
  return <fieldset disabled={busy || dirty} className="min-w-0 space-y-3">
    <div className="flex items-center justify-between">
      <h3 className="font-medium">{l("选择本机模型", "Choose local models")}</h3>
      {models.size > 0 && <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(allSelected ? [] : [...models])}>
        {allSelected ? l("清空", "Clear") : l("全选", "Select all")} · {selected.length} / {models.size}
      </Button>}
    </div>
    <div className="max-h-36 space-y-2 overflow-auto rounded-lg border p-3">
      {!models.size && <p className="text-xs text-muted-foreground">{l("请先添加本地供应商。", "Add a local provider first.")}</p>}
      {[...models].map(name => <label key={name} className="flex cursor-pointer items-center gap-2 break-all text-xs">
        <Checkbox checked={checked.has(name)}
          onChange={e => setSelected(e.target.checked ? [...selected, name] : selected.filter(m => m !== name))} />{name}
      </label>)}
    </div>
    <fieldset className="space-y-2">
      <legend className="font-medium">{l("共享范围", "Who can use these models")}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
        {(["private", "invite", "link"] as const).map(mode =>
          <label className="flex cursor-pointer items-center gap-1.5" key={mode}>
            <Input type="radio" name="visibility" checked={visibility === mode} onChange={() => setVisibility(mode)} />
            {mode === "private" ? l("仅自己", "Only me") : mode === "invite" ? l("指定用户", "Specified users") : l("通过链接分享", "Share via link")}
          </label>)}
      </div>
      {visibility === "invite" && <label className="block space-y-1.5 text-xs">
        <span>{l("受邀账号邮箱（逗号分隔）", "Cloud account emails (comma-separated)")}</span>
        <Input value={emails} autoComplete="off" placeholder="alex@example.com" onChange={e => setEmails(e.target.value)} />
      </label>}
      {visibility === "link" && <label className="block space-y-1.5 text-xs">
        <span>{l("限制用户数", "Max users")}</span>
        <Input inputMode="numeric" value={maxUsers} onChange={e => setMaxUsers(e.target.value)}
          placeholder={l("不限", "Unlimited")}
          aria-invalid={!validNetworkLimit(parseLimit(maxUsers))} />
      </label>}
    </fieldset>
    <div className="grid grid-cols-2 gap-2">
      {([
        [l("并发上限", "Concurrency"), concurrency, setConcurrency],
        [l("总请求数", "Total requests"), requests, setRequests],
        [l("每人请求数","Requests per user"),perUser,setPerUser],
        [l("单次输出 Token", "Output tokens/call"), output, setOutput]
      ] as const).map(([title, value, change]) => <label className="space-y-1.5 text-xs" key={title}>
        <span>{title}</span>
        <Input inputMode="numeric" value={value} onChange={e => change(e.target.value)}
          placeholder={l("不限", "Unlimited")}
          aria-invalid={!validNetworkLimit(parseLimit(value))} />
      </label>)}
    </div>
    <p className="text-xs leading-5 text-muted-foreground">{l(
      "留空表示不限，设置限制时请填正整数。所有人和模型共用本次共享的额度，转发失败也计次。供应商可能收费，退出 miwu 即停止。",
      "Leave blank for unlimited or enter positive integers. All users and models share the session limits. Failed attempts count. Provider fees may apply. Quitting miwu stops sharing.")}</p>
    {dirty && <p className="text-xs text-warning">{l("请先保存配置。", "Save changes first.")}</p>}
    <Button className="w-full" disabled={busy || dirty || !config.configRevision || !valid}
      onClick={async () => {
        const result = await run({action:"networkStart", uid, models:selected, policy, configRevision:config.configRevision!});
        if (result.ok) onInvite(result.invitation);
      }}>
      {visibility === "link" ? l("开始共享并生成链接", "Start sharing and create link") : l("开始共享", "Start sharing")} · {selected.length}
    </Button>
  </fieldset>;
}

export function CloudNetwork(props: CloudPanelProps) {
  const {state, uid, run, busy} = props;
  const l = useCloudLabel();
  const [tab, setTab] = useState<"local" | "received">("local");
  const [invitation, setInvitation] = useState<NetworkInvitation>();
  const [proxyKey,setProxyKey] = useState<{baseUrl:string;token:string}>();
  useEffect(()=>{
    if(!proxyKey) return;
    const timer=setTimeout(()=>setProxyKey(undefined),60000);
    return ()=>clearTimeout(timer);
  },[proxyKey]);
  const [key,setKey] = useState("");
  const [pin,setPin] = useState("");
  const [code, setCode] = useState("");
  const network = state.network;
  if (!network) return <p>{l("共享 Token 暂不可用", "Shared Token unavailable")}</p>;
  const byLink = network.devices.find(d => d.shareId === network.localShareId)?.limits?.visibility === "link";
  const trust = async (publicKey:string,allow:boolean) => {
    if (!network.localShareId) return;
    if ((await run({action:"networkTrust",uid,shareId:network.localShareId,publicKey,allow})).ok) setKey("");
  };
  const proxyButton=(shareId?: string)=> {
    if (!shareId || network.proxy) return null;
    const local = network.localShareId === shareId;
    const valid = local || (pin.startsWith("mw2." + shareId + ".") && /^mw2\.share-[a-f0-9]{32}\.[a-f0-9]{64}\.(0|[1-9]\d*)$/.test(pin));
    return <div className="space-y-2">
    {!local && <label className="block space-y-1">
      <span>{l("通过可信渠道向发布者获取本次共享的加密公钥串，勿使用 Cloud 页面提供的值。","Obtain this lease’s publisher pin outside Cloud. Never use a value from a Cloud page.")}</span>
      <Input value={pin} onChange={e=>setPin(e.target.value.trim())} placeholder="mw2.share-…" autoComplete="off"/>
    </label>}
    <Button type="button" size="sm" variant="outline" disabled={busy || !valid}
    onClick={async()=>{
      if(!window.confirm(l("启动本机加密代理会更换此设备的组网密钥，已有客户端需要重新连接。仅向可信的本机应用提供临时令牌。继续吗？",
        "Starting a encrypted proxy rotates this device’s network key. Existing clients must reconnect. Give the temporary token only to trusted local apps. Continue?"))) return;
      const result=await run({action:"networkProxy",uid,shareId,publisherPin:local ? undefined : pin,rotate:true});
      if(result.ok) {setProxyKey(result.proxy);setPin("");}
    }}>{l("启动本机加密代理","Start encrypted proxy")}</Button></div>;
  };
  const received = network.received ?? [];
  const accept = async (input: {code: string}) => {
    const result = await run({action:"networkAccept", uid, invitation: input});
    if (result.ok) { setCode(""); setTab("received"); }
  };
  const visibility = {private: l("仅自己", "Only me"), invite: l("指定用户", "Specified users"), link: l("通过链接分享", "Share via link"), market: l("公开", "Public")};
  return <div className="space-y-4 text-sm">
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="mr-auto font-medium">{l("密文中继地址", "Encrypted relay URL")}</h3>
        <Button disabled={busy} variant="ghost" size="sm" onClick={() => void run({action: "networkPortal", uid})}>
          {l("密钥与用量", "Keys and usage")}<ExternalLink size={14}/>
        </Button>
        <Button variant="ghost" size="iconSm" disabled={busy} aria-label={l("刷新", "Refresh")}
          onClick={() => void run({action: "status"})}><RefreshCw size={14}/></Button>
      </div>
      <code className="block break-all rounded-lg bg-muted px-3 py-2 text-xs">{network.baseUrl}</code>
      <p className="text-xs text-muted-foreground">{l("请勿向中继地址发送明文。应用只填写本机加密代理生成的 127.0.0.1 地址。","Never send plaintext to the relay. Configure your app with the encrypted proxy’s 127.0.0.1 URL.")}</p>
    </div>
    {network.proxy && <div className="space-y-2 rounded-lg border p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <strong>{l("本机加密代理","Local encrypted proxy")}</strong>
        <Button size="sm" variant="outline" disabled={busy} onClick={async()=>{
          if((await run({action:"networkProxyStop",uid})).ok) setProxyKey(undefined);
        }}>{l("停止代理","Stop proxy")}</Button>
      </div>
      <code className="block break-all">{network.proxy.shareId}</code>
      <code className="block select-all break-all">{network.proxy.baseUrl}</code>
      {proxyKey?.baseUrl===network.proxy.baseUrl ? <>
        <p>{l("临时令牌仅显示 60 秒。请将上方地址与令牌填入可信的本机客户端。","Token shown for 60 seconds. Enter this local URL and token in a trusted app.")}</p>
        <code className="block select-all break-all">{proxyKey.token}</code>
      </> : <p>{l("如需新令牌，请停止后重启代理。","Restart the proxy to get a new token.")}</p>}
    </div>}
    <div className="flex gap-1 rounded-lg bg-muted p-1">
      {(["local","received"] as const).map(value => <Button key={value} size="sm" disabled={busy} className="flex-1"
        variant={tab === value ? "outline" : "ghost"} aria-pressed={tab === value}
        onClick={() => setTab(value)}>
        {value === "local" ? l("共享本机", "Share local") : l("接收共享", "Invitations") + " · " + received.length}
      </Button>)}
    </div>
    <div className="space-y-3" hidden={tab !== "local"}>
      {network.sharing ? <>
        {network.localShareId && <div className="space-y-2 text-xs">
          <code className="block select-all break-all">{network.localShareId}</code>
          <p>{l("通过可信渠道把本次共享的加密公钥串交给调用方。","Send this publisher pin to the caller via a trusted channel outside Cloud.")}</p>
          <code className="block select-all break-all">{network.publisherPin}</code>
          <p>{l("通过独立渠道向对方核对完整公钥。批准后，对方可调用本次共享的全部模型。","Verify the full key outside Cloud. Approval allows access to all models on this lease.")}</p>
          <Input value={key} onChange={e => setKey(e.target.value.trim())} placeholder={l("调用设备的公钥","Caller public key")} autoComplete="off"/>
          <Button disabled={busy || !/^[a-f0-9]{64}$/.test(key)} onClick={() => void trust(key,true)}>{l("在本机批准","Approve locally")}</Button>
          {network.approved?.map(k => <div key={k} className="flex items-center gap-2"><code className="break-all">{k}</code>
            <Button disabled={busy} variant="outline" onClick={() => void trust(k,false)}>{l("撤销","Revoke")}</Button></div>)}
        </div>}
        {network.canInvite && (invitation ? <Invitation invitation={invitation} byLink={byLink}/> :
          <Button variant="outline" disabled={busy} onClick={async () => {
            const result = await run({action:"networkInvite",uid});
            if (result.ok) setInvitation(result.invitation);
          }}>{byLink ? l("查看分享链接", "Show share link") : l("查看分享码", "Show share code")}</Button>)}
        <Button disabled={busy} variant="outline" className="w-full" onClick={async () => {
          if ((await run({action: "networkStop", uid})).ok) setInvitation(undefined);
        }}>{l("停止共享本机模型", "Stop sharing local models")}</Button>
      </> : <StartSharing {...props} onInvite={setInvitation}/>}
      <p className="text-xs leading-5 text-muted-foreground">{l("请求和响应端到端加密。Cloud 可见模型名、输出上限和用量，不扣余额。供应商密钥留在本机。", "Requests and replies are end-to-end encrypted. Cloud sees model names, output limits and usage without debiting your balance. Provider keys stay here.")}</p>
      {network.devices.map(({name, models, limits, shareId}) => <div className="space-y-1 rounded-lg border p-3 text-xs" key={models[0]}>
        <strong>{name}</strong>{limits && <span> · {visibility[limits.visibility]}{limits.visibility === "link" ? ` · ${l("用户上限", "Max users")} ${limits.maxUsers ?? "∞"}` : ""} · {l("并发", "Active")} {limits.active}/{limits.maxConcurrency ?? "∞"} · {l("请求", "Requests")} {limits.requests}/{limits.maxRequests ?? "∞"} · {l("输出", "Output")} {limits.maxOutputTokens ?? "∞"}</span>}
        {proxyButton(shareId)}
        {limits?.maxRequests && limits.requests >= limits.maxRequests * 0.8 && <p className="text-warning">{l("已使用至少 80% 的共享请求额度。","At least 80% of this request budget has been used.")}</p>}
        {models.map(id => <code className="block select-all break-all text-muted-foreground" key={id}>{id}</code>)}
      </div>)}
    </div>
    {tab === "received" && <>
      {network.publicKey && <p className="text-xs">{l("本机公钥","Device public key")}<code className="block select-all break-all">{network.publicKey}</code></p>}
      <p className="text-xs leading-5 text-muted-foreground">{l("通过可信渠道交换公钥。启动加密代理后，请发布者在本机批准上方公钥。共享设备和供应商可读取请求。", "Exchange keys outside Cloud. Start the encrypted proxy, then ask the publisher to approve your public key. The publisher and provider can read requests.")}</p>
      <div className="flex gap-2">
        <Input value={code} autoComplete="off" aria-label={l("分享码或链接", "Share code or link")} placeholder={l("粘贴分享码或链接", "Paste a share code or link")} onChange={e => setCode(e.target.value)}/>
        <Button disabled={busy || !code.trim()} onClick={() => void accept({code})}>{l("接收", "Accept")}</Button>
      </div>
      {received.map(item => <div key={item.id} className="space-y-2 rounded-lg border p-3 text-xs">
        {item.models.map(model => <code className="block select-all break-all" key={model}>{model}</code>)}
        <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
          <span>{item.visibility === "link" ? `${l("用户上限", "Max users")} ${item.maxUsers ?? "∞"} · ` : ""}{l("并发", "Concurrency")} {item.maxConcurrency ?? "∞"} · {l("总请求数", "Requests")} {item.maxRequests ?? "∞"} · {l("每人","Per user")} {item.maxRequestsPerUser ?? "∞"} · {l("单次输出", "Output/call")} {item.maxOutputTokens ?? "∞"}</span>
          {proxyButton(item.id)}
        </div>
      </div>)}
    </>}
  </div>;
}
