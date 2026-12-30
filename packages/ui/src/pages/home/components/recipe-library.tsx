import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { useEffect, useState } from "react";
import type { Recipe, RecipeKind, RecipePreview } from "@miwu/core/recipes/engine";
import type { RecipeRequest } from "@miwu/core/recipes/service";
import { agentSelectOption, Button, Input, cn, type ProfileConfig } from "../shared/index";
import { useResolvedAppLanguage } from "../shared/i18n";

type Info = { models: string[]; providers: string[]; profiles: string[]; virtualModels: string[]; routing: string[]; undo?: string };
type RouteProfile = { id: string; agent?: ProfileConfig["agent"] };

function profileOption({ id, agent }: RouteProfile) {
  const option = { value: id, label: id };
  return agent ? agentSelectOption(agent, option) : option;
}

async function command<T>(request: RecipeRequest) {
  if (!window.miwu?.recipe) throw new Error("Recipe service unavailable.");
  return await window.miwu.recipe(request) as T;
}
const pretty = (value: unknown) => JSON.stringify(value, null, 2);
export function RecipeLibrary({ dirty, refresh, profiles }: {
  dirty: boolean; refresh: () => Promise<void>; profiles: Pick<ProfileConfig, "id" | "agent">[];
}) {
  const zh = useResolvedAppLanguage() === "zh";
  const tr = (en: string, cn: string) => zh ? cn : en;
  const [info, setInfo] = useState<Info>();
  const [items, setItems] = useState<Recipe[]>([]);
  const [kind, setKind] = useState<RecipeKind>("routing");
  const [selected, setSelected] = useState("");
  const [source, setSource] = useState("");
  const [document, setDocument] = useState<Recipe>();
  const [bindings, setBindings] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<RecipePreview>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const labels = { provider: tr("Providers", "供应商"), routing: tr("Routing", "路由"), "virtual-model": tr("Virtual models", "虚拟模型"), profile: tr("Profiles", "配置档案") };
  const agents = new Map(profiles.map(p => [p.id, p.agent]));
  const recipeProfiles = info?.profiles.map(id => ({ id, agent: agents.get(id) })) ?? [];
  const otherItems = { provider: info?.providers, routing: info?.routing, "virtual-model": info?.virtualModels };
  const choices = kind === "profile" ? recipeProfiles.map(profileOption)
    : (otherItems[kind] ?? []).map(value => ({ value, label: value }));
  useEffect(() => {
    let live = true;
    Promise.all([command<Recipe[]>({ action: "catalog" }), command<Info>({ action: "capabilities" })]).then(([list, data]) => {
      if (live) { setItems(list); setInfo(data); }
    }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [dirty]);

  async function run(f: () => Promise<void>) {
    setError(""); setNotice(""); setBusy(true);
    try { await f(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  function edit(text: string, item?: Recipe) {
    setDocument(item); setSource(text); setBindings({}); setPlan(undefined); setError(""); setNotice("");
  }
  async function change(action: "apply" | "rollback") {
    if (dirty) return;
    if (action === "rollback" && !window.confirm(tr("Undo the most recent recipe change?", "撤销最近一次方案应用？"))) return;
    await command({ action, document, bindings, token: action === "apply" ? plan?.token : info?.undo });
    edit("");
    await refresh();
    setInfo(await command({ action: "capabilities" }));
    setNotice(action === "apply" ? tr("Recipe applied.", "已应用方案。") : tr("Change undone.", "已撤销。"));
  }
  const sampleCards: Record<string, [string, string]> = {
    coding: ["编程别名", "将以 coding- 开头的模型请求转到指定模型。"],
    "long-context": ["长上下文", "预估超过 64,000 Token 时切换模型。"],
    backup: ["备用模型", "用一个备用模型替换全局故障切换策略。"],
    review: ["代码审查", "创建 Fusion/review 并预置审查指令，不启用内部工具。"],
    "codex-local": ["Codex 工作区", "创建 miwu 专用的 Codex 档案，不接管全局配置。"],
    openai: ["OpenAI Responses", "使用自己的 API Key 连接 api.openai.com。"]
  };
  return <fieldset disabled={busy} className="min-h-0 min-w-0 flex-1 space-y-4 overflow-auto pb-6 pr-2 text-[13px]">
    <div className="flex flex-wrap items-center gap-2">
      {(Object.keys(labels) as RecipeKind[]).map(k => <Button key={k} type="button" size="sm" variant={kind === k ? "secondary" : "ghost"}
        onClick={() => { if (kind !== k) { setKind(k); setSelected(""); edit(""); } }}>{labels[k]}</Button>)}
      <Button className="ml-auto" disabled={!info?.undo || dirty} variant="outline" onClick={() => run(() => change("rollback"))}>{tr("Undo last apply", "撤销上次应用")}</Button>
    </div>
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {items.filter(x => x.kind === kind).map(item => <Button unstyled key={item.id} type="button"
        className={cn("rounded-xl border bg-card p-3 text-left hover:bg-secondary", document?.id === item.id && "border-primary")}
        onClick={() => edit(pretty(item), item)}>
        <div className="flex items-start justify-between gap-2">
          <span className="font-medium">{zh ? sampleCards[item.id]?.[0] ?? item.name : item.name}</span>
          <span className="text-xs text-muted-foreground">
            {Object.hasOwn(sampleCards, item.id) ? tr("Built-in", "内置") : tr("Community", "社区")} · {item.version}
          </span>
        </div>
        <div className="mt-1 text-xs text-muted-foreground">{zh ? sampleCards[item.id]?.[1] ?? item.description : item.description}</div>
      </Button>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Select aria-label={tr("Export selection", "选择导出项")} value={selected} className="max-w-[240px]" onValueChange={setSelected}
        options={[
          { value: "", label: kind === "routing" ? tr("All rules and fallback", "全部规则和故障切换") : tr("Select for export", "选择要导出的项目") },
          ...choices
        ]} />
      <Button variant="outline" disabled={dirty || (!selected && kind !== "routing")} onClick={() => run(async () => {
        const item = await command<Recipe>({ action: "export", kind, select: selected || undefined });
        edit(pretty(item), item);
      })}>{tr("Export to editor", "导出到编辑器")}</Button>
      <label className="cursor-pointer rounded-md border px-3 py-2 text-xs">{tr("Open JSON", "打开 JSON")}<input type="file" accept=".json" className="sr-only" onChange={e => {
        const file = e.target.files?.[0]; e.target.value = "";
        if (file) void run(async () => {
          if (file.size > 524288) throw new Error("512 KiB max");
          edit(await file.text());
        });
      }} /></label>
      {document && <a className="text-xs underline" href={"data:application/json;charset=utf-8," + encodeURIComponent(pretty(document))} download={document.id + ".json"}>{tr("Download JSON", "下载 JSON")}</a>}
    </div>
    <Textarea className="min-h-32 font-mono" rows={source ? 9 : 4} spellCheck={false}
      placeholder={tr("Choose a recipe, paste JSON or a miwu://recipe link", "选择方案，或粘贴 JSON、miwu://recipe 链接")} value={source} onChange={e => edit(e.target.value)} />
    {Object.entries(document?.inputs ?? {}).map(([key, input]) => <label key={key} className="flex items-center gap-3">
      <span className="w-44 shrink-0">{input.title}</span>
      <Input list={input.type === "model" ? "recipe-models" : undefined} placeholder={input.type === "model" ? "provider/model" : "MCP tool"}
        value={bindings[key] ?? ""} onChange={e => { setBindings({ ...bindings, [key]: e.target.value }); setPlan(undefined); }} />
    </label>)}
    <datalist id="recipe-models">{info?.models.map(x => <option key={x} value={x} />)}</datalist>
    {dirty && <p>{tr("Waiting for local changes to save…", "正在等待本地更改保存…")}</p>}
    <div className="flex gap-2">
      {!document ? <Button disabled={!source} onClick={() => run(async () => {
        const item = await command<Recipe>({ action: "inspect", document: source });
        edit(pretty(item), item);
      })}>{tr("Check document", "检查方案")}</Button> :
      <Button disabled={dirty} onClick={() => run(async () => { setPlan(undefined); setPlan(await command({ action: "preview", document, bindings })); })}>{tr("Preview changes", "预览更改")}</Button>}
    </div>
    {plan && <section className="space-y-3 rounded-lg border p-4">
      {plan.changes.map((c, i) => <div key={i} className="break-all font-mono text-xs">{c}</div>)}
      {plan.warnings.map((w, i) => <p key={i} className="text-warning">{w}</p>)}
      {!!plan.tools.length && <p>{tr("Applying queries configured MCP servers and grants internal tool access", "应用时将查询已配置的 MCP 服务，并允许调用内部工具")} · {plan.tools.join(", ")}</p>}
      <details><summary className="cursor-pointer">{tr("Resolved configuration", "展开实际配置")}</summary><pre className="overflow-auto text-xs">{pretty(plan.resolved.spec)}</pre></details>
      {document?.kind === "routing" && <RouteSimulation profiles={recipeProfiles}
        recipe={{ document, bindings }} disabled={dirty} />}
      <Button disabled={dirty} onClick={() => run(() => change("apply"))}>{tr("Confirm and apply", "确认应用")}</Button>
    </section>}
    {error && <p role="alert" className="break-words text-destructive">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </fieldset>;
}


type RouteResult = {
  model?: string;
  requestedModel?: string;
  deniedModel?: string;
  excludedFallbacks: string[];
  omittedPlugins: string[];
  maxRetryWaitMs: number;
  source: string;
  reason: string;
  attempts: string[];
  history?: { originalModel?: string; reason: string };
  accountPlan?: { state: "static" | "live"; sampledAt?: string; maxAttempts: number; choices: { model: string; strategy: string; credentialId?: string }[] };
  omittedScripts: string[];
  steps: string[];
  diagnostics: unknown[];
};

export function RouteSimulation({ profiles, recipe, disabled, draftRule }: {
  draftRule?: RecipeRequest["draftRule"];
  profiles: RouteProfile[];
  recipe?: Pick<RecipeRequest, "document" | "bindings">;
  disabled: boolean;
}) {
  const zh = useResolvedAppLanguage() === "zh";
  const [historyId, setHistoryId] = useState("");
  const [live, setLive] = useState(false);
  const [sample, setSample] = useState(recipe ? '{"model":"coding-demo","messages":[]}' : '{"model":"default","messages":[]}');
  const [path, setPath] = useState("/v1/messages");
  const [profile, setProfile] = useState("");
  const [result, setResult] = useState<RouteResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function explain() {
    setBusy(true);
    setResult(undefined);
    setError("");
    try {
      const input = historyId ? { historyId: Number(historyId) } : { path, body: JSON.parse(sample), live };
      const result = await command<RouteResult>({ action: "explain", ...recipe, draftRule, profile: profile || undefined, ...input });
      if (result.history?.reason === "missing_or_incomplete_body") throw Error(zh ? "历史请求正文缺失或不完整，无法试算" : "Missing or incomplete historical request body");
      setResult(result);
    } catch (e) {
      setError(e instanceof SyntaxError ? (zh ? "请检查请求 JSON" : "Invalid request JSON") : String(e));
    } finally { setBusy(false); }
  }

  return <fieldset disabled={busy || disabled} className="mx-auto grid w-full max-w-3xl gap-3 rounded-lg border p-4 text-sm"
    onChange={() => { setResult(undefined); setError(""); }}>
    <legend className="px-1 font-medium">{zh ? "路由预演" : "Route preview"}</legend>
    <p className="text-xs text-muted-foreground">{disabled
      ? (zh ? "请等待保存完成" : "Waiting for settings to be saved")
      : (zh ? "预演只计算静态路由。不会执行插件、脚本或推理请求，实际可用性和额度以请求结果为准。" : "Static routing only. Plugins, scripts, inference, availability and quota checks are skipped.")}</p>
    <label>{zh ? "请求路径" : "Request path"}
      <Input value={path} onChange={e => setPath(e.target.value)} list="route-paths" />
      <datalist id="route-paths">
        {["/v1/messages", "/v1/responses", "/v1/chat/completions", "/v1beta/models/gemini:generateContent", "/v1beta/interactions"]
          .map(value => <option key={value} value={value} />)}
      </datalist>
    </label>
    <Select aria-label={zh ? "选择配置档案" : "Profile"} value={profile} onValueChange={setProfile}
      options={[{ value: "", label: zh ? "全局规则" : "Global rules" }, ...profiles.map(profileOption)]} />
    <label className="flex items-center gap-2">{zh ? "历史请求 ID（可选）" : "Log ID (optional)"}
      <Input className="max-w-32" type="number" min="1" value={historyId} onChange={e => setHistoryId(e.target.value)} />
    </label>
    {!historyId && !recipe && <label className="flex items-center gap-2"><Checkbox checked={live}
      onChange={e => setLive(e.target.checked)} />{zh ? "读取当前网关调度快照" : "Read the running scheduler snapshot"}</label>}
    <Textarea disabled={!!historyId} rows={3} value={sample} onChange={e => setSample(e.target.value)} aria-label={zh ? "示例请求 JSON" : "Sample request JSON"} />
    <Button type="button" onClick={() => void explain()}>{zh ? "模拟路由" : "Simulate"}</Button>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {result && !disabled && <div role="status" className="grid gap-2 break-words text-xs">
      <strong className="text-sm">{result.requestedModel} → {result.model || (zh ? "未命中模型" : "No model selected")}</strong>
      <p>{result.source} · {result.reason}</p>
      {result.deniedModel ? <p className="text-destructive">{zh ? "档案禁止使用此模型" : "Model blocked by profile"}</p> : <>
        <p>{zh ? "尝试顺序" : "Attempt order"} · {result.attempts.join(" → ")}</p>
        {result.history && <p>{zh ? "原模型，历史额度和轮询位置未知" : "Original model, historical quota and rotation unknown"} · {result.history.originalModel}</p>}
        {result.accountPlan && <p>{result.accountPlan.state === "live" ? result.accountPlan.sampledAt : zh ? "静态账号预演，实时额度与轮询位置未知" : "Static account preview, live quota and rotation unknown"} · {result.accountPlan.choices.map(c => [c.model, c.strategy, c.credentialId].filter(Boolean).join(" / ")).join(" → ")}</p>}
        <p>{zh ? "最多尝试" : "Maximum attempts"} {result.accountPlan?.maxAttempts ?? result.attempts.length} · {zh ? "重试等待上限（不含请求耗时）" : "Maximum backoff excluding request time"} {result.maxRetryWaitMs / 1000}s</p>
      </>}
      {!!result.excludedFallbacks.length && <p>{zh ? "档案排除的备用模型" : "Blocked fallback models"} · {result.excludedFallbacks.join(", ")}</p>}
      {!!result.omittedPlugins.length && <p>{zh ? "未执行的插件" : "Skipped plugins"} · {result.omittedPlugins.join(", ")}</p>}
      {result.omittedScripts.length > 0 && <p className="text-warning">{zh ? "跳过的脚本" : "Skipped scripts"} · {result.omittedScripts.join(", ")}</p>}
      <details><summary>{zh ? "匹配详情" : "Details"}</summary><pre className="overflow-auto">{pretty(result)}</pre></details>
    </div>}
  </fieldset>;
}
