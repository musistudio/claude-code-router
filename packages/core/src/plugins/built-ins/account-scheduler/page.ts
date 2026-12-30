import type { GatewayPluginPage, GatewayStatus } from "../../../contracts/app";
import { accountPolicy, activeAccountGroup, schedulerId, strategies, type SchedulerConfig } from "../../../contracts/account-scheduler";
import type { PluginPageRow } from "../../../contracts/plugin-page";
import type { PageHost, RegisterPage } from "../../pages";

const text = (zh: string, en: string) => ({ zh, en });
export const strategyLabels = {
  priority: text("优先级", "Priority"), weighted: text("平滑加权", "Weighted"),
  smart: text("综合额度", "Smart"), "earliest-reset": text("最早重置优先", "Earliest reset"),
  usage: text("最低用量", "Lowest usage"), pace: text("额度消耗速度", "Usage pace"), fastest: text("响应速度", "Fastest")
};
const strategyOptions = strategies.map(value => ({ value, label: strategyLabels[value] }));
const messages = {
  stopped: text("网关已停止，启动后可查看调度记录。", "Start the gateway to see routing decisions."),
  starting: text("正在启动网关…", "Starting gateway…"),
  error: text("网关启动失败", "Gateway startup failed"),
  running: text("正在读取调度状态…", "Loading scheduler status…"),
  missing: text("当前网关尚未加载调度插件。", "The current gateway has not loaded the scheduler."),
  failed: text("暂时无法读取调度状态，正在重试…", "Unable to read scheduler status. Retrying…")
};
type SchedulerPageState = GatewayStatus["state"] | "missing" | "failed";

export function registerSchedulerPage(registerPage: RegisterPage, settings: SchedulerConfig, host?: PageHost) {
  const live = host?.live?.find(item => item.pluginId === schedulerId && item.page.id === "main");
  if (live && !host?.failed) {
    registerPage(live.page, host?.onSchedulerAction);
    return;
  }
  const state = host?.failed ? "failed" : host?.live ? "missing" : host?.state ?? "stopped";
  const render = () => schedulerPage(settings, host?.accounts ?? [], state, host?.readScheduler?.());
  const update = registerPage(render(), host?.onSchedulerAction);
  // The gateway publishes fresh data on demand. Offline workspaces still expose the settings actions.
  if (host?.readScheduler) return () => update(render());
}

// Keep the page below the registry size limit even with long labels.
function displayName(value: string) {
  const name = value.slice(0, 128).replace(/[\x00-\x1f\ud800-\udfff]/gu, " ");
  return name.length < value.length ? name + "…" : name;
}

function schedulerPage(settings: SchedulerConfig, accounts: PageHost["accounts"],
  state: SchedulerPageState, status?: ReturnType<NonNullable<PageHost["readScheduler"]>>): GatewayPluginPage {
  const rows: PluginPageRow[] = [];
  const hasGroups = settings.accountGroups?.some(g => g.active);
  const scheduled = accounts.map(login => {
    const group = activeAccountGroup(settings, login.vendor);
    const inGroup = group?.members.includes(login.id) === true;
    return { ...login, enabled: login.enabled && (!group || inGroup), group: group && inGroup ? displayName(group.name) : "—" };
  });
  let budget = 32_000;
  for (const login of scheduled) {
    const policy = accountPolicy(settings, login.vendor, login.id);
    const activity = status?.activity.get(login.id);
    const row = {
      account: displayName(login.label), client: login.vendor === "codex" ? "Codex" : "Claude Code",
      ...(hasGroups ? { group: login.group } : {}),
      state: !login.enabled ? "paused" :
        activity && activity.usage == null && policy.strictQuota ? "unknown" :
        activity?.usage != null && activity.usage >= policy.hardUsagePercent ? "capped" :
        activity && activity.inFlight >= policy.maxInFlightPerAccount ? "busy" : "enabled",
      concurrent: (activity?.inFlight ?? "—") + " / " + policy.maxInFlightPerAccount,
      used: activity?.usage == null ? "—" : Math.round(activity.usage * 100) / 100,
      cap: policy.hardUsagePercent, sent: activity?.sent ?? "—"
    };
    budget -= JSON.stringify(row).length;
    if (rows.length >= 200 || budget < 0) break;
    rows.push(row);
  }
  const activity = status && [...status.activity.values()];
  return {
    id: "main", name: text("多账号调度", "Account scheduler"), icon: "users", layout: "data-table",
    description: text("在「账号管理」中管理账号，单独设置并发和用量上限。", "Open Account management to manage accounts and set individual limits."),
    actions: [
      { id: "accounts", opensDialog: true, label: text("账号管理", "Account management"), icon: "users", variant: "default" },
      { id: "policies", opensDialog: true, label: text("调度策略", "Routing policies"), icon: "settings" }
    ],
    blocks: [
      { type: "metrics", items: [
        { label: text("参与调度", "Enabled accounts"), value: scheduled.filter(a => a.enabled).length },
        { label: text("进行中", "In flight"), value: activity?.reduce((sum, a) => sum + a.inFlight, 0) ?? "—" },
        { label: text("调度次数", "Dispatches"), value: activity?.reduce((sum, a) => sum + a.sent, 0) ?? "—" }
      ] },
      { type: "tabs", items: [
        { id: "accounts", title: text("调度账号", "Accounts"), blocks: [{
          type: "table", title: text("调度账号", "Accounts"), search: accounts.length > 8,
          placeholder: text("搜索账号", "Search accounts"),
          columns: [
            { key: "account", label: text("账号", "Account"), sortable: true },
            { key: "client", label: text("客户端", "Client") },
            ...(hasGroups ? [{ key: "group", label: text("当前组", "Active group") }] : []),
            { key: "state", label: text("调度状态", "Scheduling"), type: "badge", options: [
              { value: "enabled", label: text("已启用", "Enabled") },
              { value: "paused", label: text("已暂停", "Paused") },
              { value: "unknown", label: text("等待额度", "Awaiting quota") },
              { value: "busy", label: text("并发已满", "At capacity") },
              { value: "capped", label: text("已达上限", "At cap") }
            ] },
            { key: "concurrent", label: text("并发 / 上限", "In flight / limit") },
            { key: "used", label: text("额度已用", "Usage"), type: "percent" },
            { key: "cap", label: text("用量上限", "Usage cap"), type: "percent" },
            { key: "sent", label: text("调度次数", "Dispatches"), type: "number" }
          ],
          rows, empty: text("还没有调度账号。点击「账号管理」，导入或勾选账号后保存。",
            "No accounts yet. Open Account management, import or select accounts and save."),
          footer: rows.length < accounts.length ? text(`仅展示前 ${rows.length} 个账号`, `Showing the first ${rows.length} accounts`) : undefined
        }] },
        { id: "recent", title: text("最近调度", "Recent decisions"), blocks: [{
          type: "table", title: text("最近调度", "Recent decisions"), search: true,
          placeholder: text("搜索账号或模型", "Search account or model"),
          columns: [
            { key: "at", label: text("时间", "Time"), type: "time", sortable: true },
            { key: "account", label: text("账号", "Account") },
            { key: "model", label: text("模型", "Model") },
            { key: "reason", label: text("选择依据", "Selection"), options: [
              ...strategyOptions, { value: "affinity", label: text("会话保持", "Affinity") }
            ] },
            { key: "wait", label: text("等待", "Wait"), type: "duration" }
          ],
          rows: status?.recent.map(row => ({
            at: row.at, model: displayName(row.model), account: displayName(row.credential),
            reason: row.kept ? "affinity" : row.strategy, wait: row.waitedMs
          })) ?? [],
          empty: status ? text("暂无账号调度记录", "No account dispatches yet") : messages[state],
          footer: status ? text("保留最近 30 条调度记录", "Last 30 dispatches") : undefined
        }] }
      ] }
    ],
    footer: status ? undefined : messages[state]
  };
}
