import { useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCloudLabel, type CloudPanelProps } from "../shared/cloud";

export function CloudNetwork({config, state, uid, run, dirty, busy}: CloudPanelProps) {
  const l = useCloudLabel();
  const [selected, setSelected] = useState<string[]>([]);
  const network = state.network;
  if (!network) return <p>{l("设备组网暂不可用", "Device network unavailable")}</p>;
  const models = config.Providers.filter(p => p.enabled !== false && p.name.toLowerCase() !== "miwu-cloud")
    .flatMap(p => p.models.map(m => p.name + "/" + m));
  return <div className="space-y-4 text-sm">
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-medium">{l("专属 API 地址", "Personal API URL")}</h3>
      <Button disabled={busy} variant="ghost" size="sm" onClick={() => void run({action: "networkPortal", uid})}>
        {network.hasKey ? l("密钥与用量", "Keys and usage") : l("创建组网密钥", "Create network key")}<ExternalLink size={14}/>
      </Button>
    </div>
    <code className="block select-all break-all rounded-lg bg-muted px-3 py-2 text-xs">{network.baseUrl}</code>
    <p className="text-xs leading-5 text-muted-foreground">
      {l("仅共享选中的模型。请求经 Cloud 转发，供应商密钥留在本机。Cloud 记录用量与预估费用，不扣余额。供应商可能收费。退出 miwu 后停止共享。",
        "Only selected models are shared. Cloud relays requests and records usage and estimates without debiting your balance. Provider keys stay here. Provider charges may apply. Quitting miwu stops sharing.")}
    </p>
    <div className="flex items-center justify-between">
      <h3 className="font-medium">{l("在线设备", "Online devices")} · {network.devices.length}</h3>
      <Button variant="ghost" size="icon" disabled={busy} aria-label={l("刷新", "Refresh")} onClick={() => void run({action: "status"})}><RefreshCw size={14}/></Button>
    </div>
    {network.devices.map(device => <div className="space-y-1 text-xs" key={device.models[0]}>
      <strong>{device.name}</strong>
      {device.models.map(id => <code className="block select-all break-all text-muted-foreground" key={id}>{id}</code>)}
    </div>)}
    {network.sharing ? <Button disabled={busy} variant="outline" onClick={() => void run({action: "networkStop", uid})}>
      {l("停止共享本机模型", "Stop sharing local models")}
    </Button> : <>
      <fieldset disabled={busy || dirty} className="max-h-52 space-y-2 overflow-auto">
        <legend className="mb-2 font-medium">{l("选择本机模型", "Choose local models")}</legend>
        {!models.length && <p className="text-muted-foreground">{l("请先添加本地供应商。","Add a local provider first.")}</p>}
        {models.map(name => <label key={name} className="flex cursor-pointer items-center gap-2 break-all text-xs">
          <input type="checkbox" checked={selected.includes(name)} onChange={e => setSelected(e.target.checked ?
            [...selected, name] : selected.filter(m => m !== name))} />{name}
        </label>)}
      </fieldset>
      {dirty && <p className="text-xs text-muted-foreground">{l("请先保存配置。","Save your changes first.")}</p>}
      <Button disabled={busy || dirty || !config.configRevision || !selected.length || selected.length > 128}
        onClick={() => void run({action:"networkStart",uid,models:selected,configRevision:config.configRevision!})}>
        {l("开始共享", "Start sharing")} · {selected.length}
      </Button>
    </>}
  </div>;
}
