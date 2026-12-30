// Serialized into the standalone app-server middleware. Only a model slug or
// plugin service ID goes over loopback. Thread IDs, prompts and paths stay in stdio.
export function createCodexAppSessionClient(env: NodeJS.ProcessEnv, https: typeof import("node:https")) {
  const key = env.MIWU_CODEX_USAGE_BINDING;
  const ca = env.MIWU_CODEX_USAGE_CA;
  const port = Number(env.MIWU_CODEX_WORKSPACE_BACKEND_ORIGIN?.match(/^https:\/\/localhost:(\d+)$/)?.[1]);
  if (!key || !/^[\w-]{43}$/.test(key) || !ca || !port || port > 65535 ||
      env.MIWU_PROFILE_SURFACE !== "app" || env.MIWU_CODEX_ISOLATED_IDENTITY !== "1" || env.MIWU_WORKBUDDY_PROFILE) return;
  const certificate = Buffer.from(ca, "base64");
  type Id = string | number;
  type Data = Record<string, unknown>;
  type Edit = { keyPath?: string; key?: string; value?: unknown };
  type Params = Edit & {
    model?: string; threadId?: string; edits?: Edit[]; collaborationMode?: { settings?: { model?: string } };
    threadSettings?: { model?: string }; providerId?: string; modelProvider?: string;
    marketplacePath?: string; remoteMarketplaceName?: string; pluginName?: string;
  };
  type Message = { id?: Id; method?: string; params?: Params; type?: unknown; result?: { thread?: { id?: string }; model?: string } };
  type Change = { sequence: number; method: string; thread?: string; model?: string };
  const changes = new Map<Id, Change>();
  const threads = new Map<string, { sequence: number; model: string }>();
  const reads = new Set<Promise<void>>();
  let selection = Promise.resolve();
  let sequence = 0;
  let latest = 0;
  let current = env.MIWU_CODEX_MODEL;
  let defaultModel = current;

  function post(kind: "read" | "select" | "plugin", value?: string): Promise<Data | undefined> {
    return new Promise<Data | undefined>((resolve, reject) => {
      const req = https.request({
        host: "127.0.0.1", port, ca: certificate, agent: false, path: "/__miwu/codex/read", method: "POST",
        signal: AbortSignal.timeout(kind === "plugin" ? 7500 : 2500),
        headers: { authorization: "Bearer " + key, "content-type": "application/json" }
      }, res => {
        if (res.statusCode !== 200) { res.resume(); resolve(undefined); return; }
        let text = "";
        res.setEncoding("utf8");
        res.on("error", reject);
        res.on("data", chunk => {
          text += chunk;
          if (text.length > (kind === "plugin" ? 512 : 64) * 1024) req.destroy(new Error("Desktop response too large"));
        });
        res.on("end", () => {
          try { resolve(JSON.parse(text)); } catch { resolve(undefined); }
        });
      });
      req.on("error", reject);
      req.end(JSON.stringify(kind === "plugin" ? { kind, pluginId: value } : { kind, model: value }));
    }).catch(() => undefined);
  }

  function track({ id, method, params }: Message) {
    if (typeof id !== "number" && typeof id !== "string") return;
    if (!method || !["thread/start", "thread/resume", "thread/fork", "thread/settings/update", "turn/start", "config/value/write", "config/batchWrite"].includes(method)) return;
    let model: unknown = params?.model ?? params?.collaborationMode?.settings?.model;
    if (method === "thread/settings/update" && !model) return;
    if (method.startsWith("config/")) {
      const edits = method === "config/value/write" ? [params] : params?.edits;
      if (!Array.isArray(edits)) return;
      model = edits.findLast(edit => (edit?.keyPath ?? edit?.key) === "model")?.value;
      if (!model) return;
    }
    if (changes.size >= 512) changes.delete(changes.keys().next().value!);
    changes.set(id, { method, sequence: ++sequence, thread: params?.threadId, model: typeof model === "string" ? model.trim() : undefined });
  }

  function accept({ id, result, method, params }: Message) {
    let change: Change;
    if (method === "thread/settings/updated" && params?.threadId && params.threadSettings?.model) {
      change = { method, thread: params.threadId, model: params.threadSettings.model, sequence: ++sequence };
    } else {
      if (method || id == null || !changes.has(id)) return;
      change = changes.get(id)!;
      changes.delete(id);
      if (!result) return;
    }
    const thread = result?.thread?.id ?? change.thread;
    const previous = thread ? threads.get(thread) : undefined;
    const model = result?.model || change.model || previous?.model || defaultModel;
    if (typeof model !== "string" || !model || model.length > 512) return;
    if (typeof thread === "string" && (!previous || change.sequence > previous.sequence)) {
      if (threads.size >= 1024) threads.delete(threads.keys().next().value!);
      threads.set(thread, { sequence: change.sequence, model });
    }
    if (change.sequence < latest) return;
    latest = change.sequence;
    if (change.method.startsWith("config/")) defaultModel = model;
    current = model;
    // Preserve selection order without stalling unrelated app-server calls.
    selection = selection.then(async () => {
      if (latest === change.sequence) await post("select", model);
    });
  }

  function forward(line: string, complete: (reply?: Data) => void) {
    if (reads.size >= 32 || (!line.includes("account/rateLimits/read") && !line.includes("plugin/read"))) return false;
    let request: Message;
    try { request = JSON.parse(line); } catch { return false; }
    if ((request?.method !== "account/rateLimits/read" && request?.method !== "plugin/read") ||
        request.type != null || "result" in request || "error" in request ||
        !["number", "string"].includes(typeof request.id)) return false;
    const params = request.params ?? {};
    if (typeof params !== "object" || Array.isArray(params) || params.providerId != null || params.modelProvider != null ||
        (params.threadId != null && typeof params.threadId !== "string")) return false;
    const plugin = request.method === "plugin/read";
    if (plugin && (!env.MIWU_CODEX_REMOTE_CLI_URL || params.threadId != null || params.marketplacePath != null ||
        params.remoteMarketplaceName !== "openai-curated-remote" || typeof params.pluginName !== "string" ||
        !/^(?:plugins?_|plugins~Plugin_|Plugin_)[\w-]{1,248}$/.test(params.pluginName))) return false;
    const model = params.threadId == null ? current : threads.get(params.threadId)?.model;
    if (params.threadId != null && !model) return false;
    const task = (plugin ? post("plugin", params.pluginName) : post("read", model)).then(result => {
      complete(result?.[plugin ? "plugin" : "rateLimits"] ? { id: request.id, result } : undefined);
    }).finally(() => reads.delete(task));
    reads.add(task);
    return true;
  }

  return { track, accept, forward, drain: () => Promise.allSettled(reads) };
}
