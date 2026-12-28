---
title: 扩展机制
pageTitle: 扩展机制
eyebrow: 扩展
lead: 了解 miwu 扩展如何加载、能注册哪些能力，并从零创建、安装和调试自己的扩展。
---

## 扩展类型

miwu 的扩展分为三类运行模型：

| 类型 | 配置位置 / 标识 | 运行位置 | 适合做什么 |
| --- | --- | --- | --- |
| **可信应用（`application-v1`）** | `plugins[]` 且 `runtime: "application-v1"` | 独立隔离 Node 子进程（`--permission`） | 本机交互页面、按应用隔离的 SQLite 键值存储、按模型白名单授权的 `gateway.chat` 调用 |
| **Wrapper plugin** | `plugins[]` | miwu 管理宿主进程 | 注册本地 HTTP 路由、启动本地后端、请求改写、添加内置浏览器入口、连接供应商账号用量 |
| **Core / 声明式 Provider plugin** | `providerPlugins` 或 `plugins[].coreGateway` | 原生 RestAI 网关 / Core runtime | 声明式改写上游请求头/参数/正文，或扩展网关请求/响应/账单生命周期钩子（内置 `openrouter-discount-provider-router` 即基于此机制） |

需要发布轻量化独立本机页面或工具时，优先使用 **`application-v1` 可信应用**；需要深度挂载网关路由或账号余额连接器时，再使用 Wrapper / Core plugin。

`plugins[]` 是扩展包的安装单位。一个扩展包可以分别暴露三个运行面：

| 运行面 | 配置键 | 启用内容 |
| --- | --- | --- |
| App | `surfaces.apps` | 来自 `apps` 或 `ctx.registerApp` 的内置浏览器入口 |
| Gateway | `surfaces.gateway` | 网关路由、请求改写、HTTP 后端、core gateway 配置和虚拟模型配置 |
| Provider | `surfaces.provider` | Core provider plugins 和 Provider 账号连接器 |

为了兼容旧配置，三个运行面默认都启用。可以把某个运行面设为 `false`，保留扩展包但禁用对应能力。静态 App 入口可以只声明 `apps` 且不配置 `module`；动态 App 入口仍可通过 App 运行面从 JavaScript 注册，并且必须声明 `trusted-code`。

## 直连账号

在「供应商」或「扩展」中打开「直连账号」，通过官方客户端添加 Claude Code 或 Codex 登录。可以只用一次，或为两个客户端分别设定默认账号。桌面版还可以右键托盘切换默认账号。桌面「本次使用」打开系统终端，网页版提供可复制的启动命令。需要留在当前项目目录时，直接在该目录运行命令。

直连无需启动网关或启用调度。每个登录有单独的设置、插件和历史。选择只影响后续启动，不切换已运行的任务，限流时也不会自动换号。已加入调度池的登录在直连会话期间会暂停参与新请求。选择「跟随系统」后会继续使用原有系统配置，其中可能包含网关。退出默认账号前请先解除默认选择，并从调度池移除。

以下命令使用 npm 版的 `miwu`。桌面版请使用面板中显示的命令名。将尖括号内的标记连同括号替换成 `list` 给出的 ID。`run --account` 只覆盖本次启动。

```sh
miwu account add claude work
miwu account add codex personal
miwu account list
miwu account use claude <claude-id>
miwu account use codex <codex-id>
miwu account run claude -- --resume
miwu account run codex --account <codex-id> -- resume
miwu account check claude
miwu account reset claude
```

要让交互终端中的 `claude` 和 `codex` 使用这些默认值，先预览并确认安装，再打开新终端。最后一行用于卸载。支持 Zsh、Bash 和 Fish，替换命令中的 `zsh` 即可。Bash 登录终端需要读取 `~/.bashrc`。已有别名或函数优先，`status` 只检查启动文件中的集成片段。

```sh
miwu account shell install zsh
miwu account shell install zsh --confirm
miwu account shell status zsh
miwu account shell remove zsh --confirm
```

发现登录身份变化、URL、密钥、供应商或受管策略冲突时，直连会停止。`miwu account check codex system` 可检查原生目录。保留组织策略，通过原有档案管理功能处理已知的全局接管。

要保留系统目录中的历史并重新登录，运行 `miwu account login claude` 或 `miwu account login codex` 查看提示。关闭相关任务后追加 `--confirm`。Codex 可能在浏览器授权前撤销原登录，即使取消也可能需要重新授权。实验性命令 `miwu account workspaces codex` 列出系统当前登录的工作区，`miwu account workspace codex <id>` 预览切换，追加 `--confirm` 执行。工作区切换可能停止已加载的线程。两项操作均不修改直连默认选择。

## 内置多账号调度

打开 **扩展 → 多账号调度**，在齿轮面板保存设置，再打开开关并保存配置。无需安装模块。未启用时保持原路由行为。首次启用默认是 `shadow`，只模拟选择，不额外发出推理请求。确认请求详情里的 `account-scheduler.shadow` 后，切换到 `enforce` 让插件实际分配账号。托管网关维护调度状态。独立 Rust 进程会拒绝启用了此插件的配置。

### 添加独立登录

1. 在本机安装官方 Codex 或 Claude Code CLI。打开 **扩展 → 多账号调度 → 登录与额度**，可先填写备注名。每次点「添加」都会在独立目录发起官方浏览器登录。需要换账号时，在浏览器里确认账号和工作区。
2. 勾选需要参与调度的账号，点 **启用调度并保存**。这会让现有策略一起进入执行模式。只登录、未勾选的账号不会接收流量。要退出账号，先取消勾选并保存，再确认退出。退出只处理本机登录，保留原生会话历史。
3. **Codex** 会创建独立的 `Codex-OAuth` 供应商，重名时加序号，默认用 `smart` 和 `turn`。在档案或规则中选择这个供应商下的模型，原来的默认路由保持不变。模型取自本机目录，可在供应商设置中调整。只有官方 Responses 地址可使用这些登录。
4. **Claude Code** 会创建独立的 `Claude-OAuth` 供应商，重名时加序号。默认使用 `smart` 策略和 `session` 亲和性，优先沿用当前会话的可用账号。登录和令牌刷新均由官方 CLI 负责。

Codex 为每个账号使用独立的 `CODEX_HOME` 和本地 `auth.json`，令牌由 [Codex CLI](https://developers.openai.com/codex/auth/) 管理。托管网关通过 [App Server](https://developers.openai.com/codex/app-server) 查询各账号额度，临近到期时刷新，同一账号的并发刷新合并。遇到 401 会在预算内尝试刷新一次，429 会按重试时间或重置时间冷却。已开始输出的流只影响后续选择。面板可以手动查额度。保护好 miwu 数据目录，配置、云同步和界面不会包含这些令牌。

Claude Code 为每个账号使用独立的 `CLAUDE_CONFIG_DIR`。点「查额度」可打开该账号的 [`/usage`](https://code.claude.com/docs/en/commands)。面板显示来自[状态栏](https://code.claude.com/docs/en/statusline)或官方 CLI 的额度事件的最近余量和重置时间，首次响应前可能没有读数。启用严格额度检查前先让账号产生有效读数。遇到 [StopFailure](https://code.claude.com/docs/en/hooks) 限流事件时，若没有明确的重置时间，会先避开这个账号 5 分钟。按 [Claude Code 的授权要求](https://code.claude.com/docs/en/legal-and-compliance)，插件不读取或转发 Claude.ai 订阅令牌。

### 在原生 Claude Code 中使用 Claude-OAuth

1. 打开 **扩展 → 多账号调度 → 登录与额度**，添加并勾选自己的 Claude Code 账号，点 **启用调度并保存**。一个账号即可使用，要自动切换请至少勾选两个。只选择允许接收完整对话、文件内容和工具结果的账号。
2. 在 **档案 → Claude Code** 中选择全局档案，把模型设为 `Claude-OAuth/claude-sonnet-4-6` 等账号支持的模型，保存并应用。只创建供应商不会更改默认路由。若使用仅供 miwu 启动的档案，仍从该档案启动。
3. 保持 miwu 原有网关运行，在项目目录直接运行 `claude`。首次应用全局档案前已经打开的进程可能需要退出一次，再用 `claude --resume` 恢复。之后切换账号无需重启会话。

档案沿用 [Claude Code 的网关配置](https://code.claude.com/docs/en/llm-gateway)与 miwu 网关凭据。没有额外监听端口或托管终端。这个供应商仅支持本机经过认证的 Claude Code Messages 请求。其他客户端请使用 API Key 供应商。

- **切换时机**。回复内容或工具调用发往前台之前，明确的 429 会让账号冷却，401 会标记账号需要重新登录。调度器可在「最多上游尝试」范围内用其他可用账号重试。开始输出后不重放请求，避免工具重复执行。403 或账号耗尽时，错误会返回原生界面。
- **工具与历史**。前台保留斜杠命令、审批、工具执行和会话历史。网关通过短时运行的官方 CLI 使用独立登录，按请求在临时目录中准备指令、历史和工具声明，完成后清理。启动和载入历史会增加延迟，部分服务端工具和模型参数可能不兼容。已在 Claude Code 2.1.357 验证。
- **旧配置**。加载配置时，原有 `claudeAccounts` 选择会迁移成供应商登录引用。原来的 `--gateway` 和 `--auto-resume` 启动方式已移除。仍需单账号直连时可用 `miwu run --claude-pool --direct`。

### 手动配置

下面的对象放在 `plugins` 数组中。请将示例供应商、模型与凭据 ID 替换成现有配置。仅需按 Key 权重分流时，可删掉 `providers`、`quotaPools` 和 `groups`。

```json
{
  "id": "account-scheduler",
  "enabled": true,
  "config": {
    "mode": "enforce",
    "maxUpstreamAttempts": 4,
    "maxWaitMs": 1500,
    "defaultPolicy": {
      "strategy": "weighted",
      "affinity": "off",
      "maxInFlightPerAccount": 2,
      "queueLimit": 8,
      "queueWaitMs": 250,
      "onExhausted": "reject",
      "hardUsagePercent": 100,
      "strictQuota": false
    },
    "providers": {
      "primary": { "strategy": "smart", "affinity": "turn" }
    },
    "quotaPools": {
      "primary/a": "shared",
      "secondary/default": "shared"
    },
    "groups": [
      {
        "id": "coding",
        "strategy": "weighted",
        "members": [
          { "model": "primary/code", "weight": 3 },
          { "model": "secondary/code", "weight": 1 }
        ]
      }
    ]
  }
}
```

### 策略与额度

在供应商的凭据池设置每个凭据的 `id`、`priority`、`weight` 和 `limits`。优先级数字小的先用。`priority` 沿用按位置设定的隐式优先级，同层按预计利用率排序，首层都达到 80% 时允许溢出。其他策略把未填的优先级视为 1。

- `weighted` 在同档健康账号中按请求数平滑轮询。两把同档 Key 权重分别为 3 和 1 时，无保持、无失败的连续 100 次调用会分成 75 和 25 次。
- `smart` 优先使用健康且大窗口较早重置的账号。短窗口用至 90% 时降档，任一窗口达到 98% 时放到最后。`usage` 优先低用量，`pace` 按同单位窗口中最紧的每小时剩余比例排序。`fastest` 根据首个响应块和输出速度估算 200 个输出 Token 的耗时。
- `turn` 尽量让同轮工具结果沿用账号，`session` 按会话保持。缺少可信会话标识时不启用软保持。已有 WebSocket 和上游保管的响应资源仍绑定原账号。
- `providers` 按供应商 ID 覆盖默认策略。`quotaPools` 用 `供应商 ID/凭据 ID` 指定共享池，无凭据池时使用 `default`。共享同类窗口和并发限制取严格值。不同账号不要共用同一池名。`strictQuota` 要求有效读数，无法取得时暂停请求。接近 `hardUsagePercent` 的最后 5 个百分点时每账号只允许一个在途请求。
- `group/coding` 可用于请求、路由目标和档案。仅使用显式配置的平铺成员，受限档案同时需要组和具体成员的授权。成员权重与内部凭据个数独立。`next-allowed-model` 允许在账号耗尽时继续获准的模型计划。普通 400、策略拒绝、已开始输出的请求和媒体操作不会被重放。

### 本机账号与诊断

凭据行可选 API 密钥或 `authRef`。Codex 引用由面板自动生成。Kimi CLI OAuth 使用已在本机导入、启用并具有独立授权文件的供应商 ID，两个 Kimi 供应商地址均须为 `https://api.kimi.com/coding/v1`。同一个授权共享并发、额度和刷新。引用只在执行模式下可用。关闭插件或改回观察模式前，先禁用引用行，并将档案中的组目标改回具体模型。云同步会移除引用并停用需要重新绑定的供应商。

```sh
miwu routing explain body.json --path /v1/chat/completions
miwu routing explain body.json --live --profile development
miwu routing explain --history-id 42
```

静态预演不会移动轮询位置。`--live` 读取当前进程的快照，查看 `accountPlan.state` 确认是否命中。使用历史请求 ID 只按现有规则重新计算，缺失正文或历史调度状态时会标明不确定。启用请求日志后，可在决策轨迹检查排队、容量预占、账号冷却和结算。

本地计数以单进程为界，重启或重载网关会重置。流结束后按可靠的用量读数校正预留 Token，缺读数时保留估算。远端计量可能滞后。不要将本地限制用作跨实例的费用保证。

## 用 CLI 开发、安装和调试插件

仅安装桌面端时，把下面的 `miwu` 换成设置页复制的 `miwu-app` 完整路径。`plugin docs` 内置开发指南，支持离线使用。

`check` 读取清单并检查入口语法。先审核源码和权限，再执行带 `--confirm` 的命令。调试使用临时数据目录，插件代码仍能以当前用户身份访问系统和网络。

```sh
miwu help plugin develop --json
miwu plugin init ./hello --template route
miwu plugin check ./hello
miwu plugin debug ./hello --path /plugins/hello/health --config '{"message":"test"}' --confirm
miwu plugin install ./hello --dry-run
miwu plugin install ./hello --confirm
miwu plugin status hello
```

本地安装直接引用目录。修改源码后可重复 `debug`，修改清单后重新预览并安装。`plugin status` 显示当前网关加载状态，`plugin get` 显示已保存配置。`gateway restart` 会中断整个网关的流量。

另有 `--template app` 和 `--template transform`。用 `miwu plugin docs app`、`miwu plugin docs transform` 和 `miwu plugin docs debug` 查看示例、请求参数及排错方法。

运行示例后，检查 `response.status` 是否为 `200`、`response.body.message` 是否为 `test`。`plugin debug` 仅加载目标插件，默认不传入保存的自定义配置、供应商密钥或模型授权。它通过本地回环调用处理函数，线上网关鉴权需要另行验证。

```sh
miwu plugin init ./tagger --template transform
miwu plugin debug ./tagger --mode transform --body '{"model":"demo"}' --confirm
miwu plugin init ./my-app --template app
miwu plugin debug ./my-app --path / --confirm
```

`plugin install` 接受市场 ID、`./目录` 或绝对路径。重新安装同一目录的相同入口时，会重新读取权限和运行面，保留自定义配置及启用状态，清除应用和浏览器授权。用 `plugin disable <id> --confirm` 暂停插件，或用 `plugin remove <id> --confirm` 移除配置并保留源码。

## Electron 浏览器 SDK

### 用 Electron 读取网页余额

打开 miwu 桌面端。先检查生成的代码，再运行调试命令。测试页只在本机运行，预期返回 `42.50 USD` 和网络请求元数据。截图路径必须是新文件。调试使用临时会话，无法复用真实登录态。

```sh
miwu help plugin browser --json
miwu plugin init ./demo-browser --template browser
miwu plugin check ./demo-browser
miwu plugin debug ./demo-browser --mode browser --browser fixture --screenshot ./demo.png --confirm
```

用 `miwu plugin docs browser` 查看 SDK、授权和接入余额卡片的步骤。正式使用前要按目标页面调整选择器。在插件设置中填写站点，或使用 `miwu plugin grant-browser`。运行 `miwu plugin revoke-browser demo-browser --confirm` 可撤销授权。

如果需要登录，在确认已授权站点后运行 `miwu plugin login demo-browser --url https://example.org/login --confirm`。用户核对窗口标题中的站点，在网页上登录后点击「完成登录」，也可按 Ctrl+Enter（macOS 用 ⌘ Enter）或关闭窗口。按 Esc 可取消。命令只确认窗口交接结束，登录是否成功请用 `balance refresh` 验证。

### 页面操作与登录

普通插件使用 `ctx.browser`，余额连接器使用 `resolve({ browser, connector })`，独立应用使用处理函数第二个参数中的 `browser`。清单在原有权限外声明 `browser`。只有桌面端提供宿主且用户已授权时，`browser.available` 才为真。权限限制 SDK 的行为，普通插件仍是以用户权限执行的本地代码。

```js
const page = await browser.open({ url, background: true })
try {
  await page.waitForSelector("#balance")
  const fields = await page.read({ balance: "#balance", unit: "#unit" })
  return fields
} finally {
  await page.close()
}
```

默认会话 `plugin` 持久保存该插件入口的登录态。`temporary` 每页使用新的临时会话。`shared` 复用内置浏览器登录态，需单独开启，插件可在允许的站点以你的身份操作。每个宿主最多打开四个页面。按顺序等待操作完成，常规超时默认为 15 秒。

- 用 `page.goto(url)` 导航，`page.url()` 返回来源和路径。`page.text(css)` 读取文本，`page.read(fields)` 一次读取最多 32 个字段。选择器作用于顶层文档。
- 用 `page.fill(css, value)` 填写普通输入框，`page.click(css)` 点击。登录时在用户主动发起的流程中调用 `await page.login({ url, timeoutMs: 120000 })`。用户在窗口内完成登录后关闭窗口继续，按 Esc 取消。登录期间页面操作暂停。调用方超时仍然生效。
- `page.screenshot()` 返回不超过 4 MiB 的 Base64 PNG。`page.network()` 取出并清空最近 100 条请求元数据，只含来源、方法、类型、状态码或拦截标志。两项分别需要授权。妥善保管截图及日志。

### 授权与接入

用已启用的供应商替换 `lab`，替换站点和页面地址，并调整模板中的 `#balance` 与 `#unit`。确保桌面端网关正在运行，检查 `plugin status` 返回 `state: loaded` 和 `browser: true`。需要调试目标页面时，将 `--browser fixture` 换成 `--browser '["https://example.org"]' --body '{"url":"https://example.org/account"}'`。

```sh
miwu plugin install ./demo-browser --dry-run
miwu plugin install ./demo-browser --confirm
miwu plugin grant-browser demo-browser --data '{"origins":["https://example.org"],"shared":false,"screenshots":false,"network":false}' --confirm
miwu plugin status demo-browser
miwu balance add lab --data '{"type":"plugin","id":"web","pluginId":"demo-browser","connectorId":"balance","options":{"url":"https://example.org/account"}}' --show both --confirm
miwu balance refresh lab
```

在插件设置里每行填写一个完整来源。最多允许 32 个 HTTPS 来源或本机回环 HTTP 来源。单独列出重定向和资源所需的来源，不带路径、通配符或凭据。授权命令会替换所有站点和选项，未指定的选项默认关闭。清空站点或撤销授权会停用 SDK，持久会话数据仍保留。重新安装、更新或回退后需重新授权。

## 加载机制

启动网关时，miwu 会读取配置里的 `plugins` 数组，并按顺序处理每个 `enabled !== false` 的扩展：

1. miwu 按运行面加载 `apps`、`coreGateway.virtualModelProfiles`、`coreGateway.config` 和 `coreGateway.providerPlugins`。
2. 当任一启用的运行面需要 JavaScript 注册能力时，会加载扩展模块。`module` 必须解析到明确的本地 JavaScript 文件路径，例如绝对路径、`~/` 开头路径，或相对 miwu 配置目录的 `./...` 路径。
3. 任何通过 `module` 加载 JavaScript 的扩展都必须显式声明 `trusted-code` 权限。权限不是操作系统级沙箱；它用于限制 miwu 插件 API，并把“执行本地代码”的信任边界显式化。
4. 如果没有配置 `module`，miwu 不会再加载内置兜底扩展。
5. 模块可以导出函数，也可以导出包含 `setup(ctx)` 或 `activate(ctx)` 的对象。
6. 扩展停止时，miwu 会反向执行 `stop`、`onStop` 钩子，并关闭该扩展注册的 HTTP 后端和 SQLite store。

扩展模块常见导出形式：

```js
"use strict";

module.exports = {
  async setup(ctx) {
    ctx.logger.info("extension loaded");
  },
  async stop() {
    // 可选：释放扩展自己持有的资源。
  }
};
```

也可以直接导出函数：

```js
"use strict";

module.exports = async function setup(ctx) {
  ctx.logger.info(`loaded ${ctx.pluginId}`);
};
```

`setup(ctx)` 或 `activate(ctx)` 可以直接调用 `ctx.register...` 方法，也可以返回注册对象。返回对象支持 `apps`、`gatewayRoutes`、`gatewayRequestTransforms`、`providerAccountConnectors`、`coreGateway`、`virtualModelProfiles`、`stop` 和 `onStop`。

## ctx 能力参考

`setup(ctx)` 的 `ctx` 包含这些常用字段和方法：

| 字段或方法 | 说明 |
| --- | --- |
| `ctx.pluginId` | 当前扩展 ID |
| `ctx.pluginConfig` | `plugins[].config` 中的自定义配置 |
| `ctx.config` | 当前 miwu AppConfig 快照 |
| `ctx.logger` | 带 `[plugin:<id>]` 前缀的 `debug/info/warn/error` 日志 |
| `ctx.paths.configDir` | miwu 配置目录 |
| `ctx.paths.dataDir` | miwu 数据目录 |
| `ctx.paths.pluginDataDir` | 当前扩展专属数据目录 |
| `ctx.registerGatewayRoute(route)` | 在 miwu 网关上注册本地 HTTP 路由 |
| `ctx.registerHttpBackend(backend)` | 启动一个本地 HTTP 后端，返回 `{ url, host, port }` |
| `ctx.registerGatewayRequestTransform({ id, transform })` | 改写网关请求体、请求头或路由模型 |
| `ctx.registerApp(app)` | 在内置浏览器应用列表里添加入口 |
| `ctx.openSqliteStore(options)` | 在扩展数据目录打开 SQLite store |
| `ctx.browser` | 在授权站点导航、操作页面并读取内容 |
| `ctx.registerProviderAccountConnector(connector)` | 注册供应商账号余额或额度读取器 |
| `ctx.registerCoreGatewayProviderPlugin(plugin)` | 向 core gateway 注入 provider plugin |
| `ctx.registerCoreGatewayVirtualModelProfile(profile)` | 向 core gateway 注入虚拟模型配置 |

Provider account connector 的 `resolve(request)` 会收到 `request.fetchProviderAccountJson({ endpoint, method, requestOrigin, credentials, headers, body, timeoutMs })`。它通过 miwu Desktop 的内置浏览器会话发请求，因此 `credentials: "include"` 可以为同源账号 API 带上浏览器 Cookie。

Gateway route handler 会额外收到 helper：

| Helper | 说明 |
| --- | --- |
| `helpers.readBody(request)` | 读取请求 body，返回 `Buffer` |
| `helpers.readJson(request)` | 读取并解析 JSON body |
| `helpers.sendJson(response, statusCode, body)` | 返回 JSON 响应 |

`registerGatewayRoute` 默认使用 `auth: "gateway"`。如果 miwu 配置了 API Key，请求必须带 `Authorization: Bearer <key>` 或 `x-api-key: <key>`。仅调试或本地公开状态页建议使用 `auth: "none"`。

## 创建第一个扩展

创建一个目录，例如 `~/miwu-extensions/hello-extension`：

```text
hello-extension/
  plugin.json
  index.cjs
```

`plugin.json` 用于让 miwu 的本地扩展选择器识别扩展 ID、名称和入口文件：

```json
{
  "id": "hello-extension",
  "name": "Hello Extension",
  "module": "index.cjs",
  "surfaces": ["apps", "gateway"],
  "permissions": ["trusted-code", "apps", "gateway-routes", "http-backends"],
  "apps": [
    {
      "id": "hello-status",
      "name": "Hello Status",
      "url": "http://127.0.0.1:3456/plugins/hello"
    }
  ]
}
```

`index.cjs` 注册一个状态路由和一个 echo 后端。

```js
"use strict";

module.exports = {
  async setup(ctx) {
    ctx.registerGatewayRoute({
      auth: "none",
      id: "hello-status",
      method: "GET",
      path: "/plugins/hello",
      handler(_request, response, helpers) {
        helpers.sendJson(response, 200, {
          ok: true,
          plugin: ctx.pluginId,
          message: ctx.pluginConfig?.message || "hello from miwu"
        });
      }
    });

    const backend = await ctx.registerHttpBackend({
      id: "hello-echo",
      async handler(request, response, helpers) {
        const body = request.method === "POST"
          ? (await helpers.readBody(request)).toString("utf8")
          : "";

        helpers.sendJson(response, 200, {
          method: request.method,
          path: request.url,
          body
        });
      }
    });

    ctx.logger.info(`hello backend listening at ${backend.url}`);
  }
};
```

这个扩展会暴露：

- `GET /plugins/hello`：直接挂在 miwu 网关上，用来验证扩展是否加载。
- 一个本地 echo 后端：由 miwu 自动分配端口。

## 安装扩展

在示例目录的上一级执行以下命令。检查代码和权限后再确认安装。

```sh
miwu plugin check ./hello-extension
miwu plugin debug ./hello-extension --path /plugins/hello --confirm
miwu plugin install ./hello-extension --dry-run
miwu plugin install ./hello-extension --confirm
```

也可从桌面端安装。

1. 打开 **Extensions** 页面。
2. 点击添加扩展，选择本地扩展目录。
3. 选择刚创建的 `hello-extension` 目录。
4. 保存配置。
5. 打开 **Server** 页面，重启网关。

miwu 在 SQLite 中保存运行配置。通过 CLI 或桌面端写入，下面的 JSON 展示保存后的字段。

```json
{
  "plugins": [
    {
      "id": "hello-extension",
      "enabled": true,
      "module": "/Users/you/miwu-extensions/hello-extension/index.cjs",
      "surfaces": { "apps": true, "gateway": true, "provider": false },
      "permissions": ["trusted-code", "apps", "gateway-routes", "http-backends"],
      "config": {
        "message": "hello from my config"
      }
    }
  ]
}
```

保存扩展配置后需要重启网关。配置数据库位置见 [配置数据库位置](/configuration/configuration-file/)。

本地目录选择器会按顺序识别这些入口信息：

- `plugin.json`
- `miwu-plugin.json`
- `.miwu-plugin/plugin.json`
- `.codex-plugin/plugin.json`
- `package.json` 里的 `main`、`miwu.module` 或 `miwuPlugin.module`

如果目录中没有清单文件和 package.json，miwu 会尝试目录里的 `index.cjs`、`index.mjs`、`index.js`、`plugin.cjs`、`plugin.mjs` 或 `plugin.js`。

## 调试扩展

先运行 `miwu plugin debug ./hello-extension --mode setup --confirm` 查阅 `routes`、`apps` 和 `logs`。用 `--path /plugins/hello` 测试具体路由。通过 `--timeout 5000` 限制运行时间，执行失败时用 `--json` 读取标准错误中的 `error`。下面的步骤适用于需要验证正式网关和源码的场景。

### 1. 先做语法检查

CommonJS 扩展可以运行：

```bash
node --check ~/miwu-extensions/hello-extension/index.cjs
```

如果扩展依赖 npm 包，先在扩展目录安装依赖，并确保入口文件能被 Node 解析。

### 2. 用源码模式启动 miwu

在 miwu 仓库根目录运行：

```bash
npm install
npm run dev
```

扩展里的 `ctx.logger.info/warn/error` 会出现在启动 miwu 的终端中，前缀类似 `[plugin:hello-extension]`。

### 3. 验证 Gateway route

启动网关后，请求状态路由：

```bash
curl http://127.0.0.1:3456/plugins/hello
```

如果路由使用默认的 `auth: "gateway"`，并且 miwu 已配置 API Key：

```bash
curl -H "Authorization: Bearer <MIWU_API_KEY>" http://127.0.0.1:3456/plugins/hello
```

也可以使用：

```bash
curl -H "x-api-key: <MIWU_API_KEY>" http://127.0.0.1:3456/plugins/hello
```

### 4. 验证 HTTP 后端

在网关运行期间，使用示例日志中的 `backend.url` 直接访问本地后端。调试进程退出时会关闭临时后端。

### 5. 常见问题

| 现象 | 排查方向 |
| --- | --- |
| 扩展没有加载 | 检查 `plugins[].enabled`、`plugins[].module` 路径和终端里的 `[plugin:<id>]` 报错 |
| `GET /plugins/hello` 返回 404 | 确认网关已重启，路由 `path` 或 `pathPrefix` 是否以 `/` 开头 |
| 返回 401 | 路由默认需要 gateway API Key；调试路由可显式设置 `auth: "none"` |
| 修改代码不生效 | Wrapper plugin 会在网关重启时重新加载；只有进程卡住时才需要重启 miwu |
| 端口被占用 | `registerHttpBackend` 不传 `port` 会自动分配端口；固定端口冲突时改回自动分配 |

## 安全建议

- 只有状态页、健康检查或本机调试路由才使用 `auth: "none"`。
- 不要在日志里打印 API Key、OAuth token、Cookie 或完整请求头。
- 扩展写入文件时优先使用 `ctx.paths.pluginDataDir`。
- 对 `readJson` 得到的外部输入做类型校验。
- 代理转发到外部 upstream 时，明确处理 header 白名单，避免把本地鉴权信息转发到不可信服务。

## 可信应用（`application-v1`）

`application-v1` 是 miwu 4.0 新增的隔离应用运行时，适合封装带本机界面、轻量本地存储与受控模型调用能力的小型应用（参考仓库示例 `examples/applications/counter/`）。

- **目录与入口**：包含 `plugin.json`（声明 `"runtime": "application-v1"`）与单文件 ESM 入口。入口默认导出 `ApplicationHandler(input, context)`：
  - `input`：`{ method, path, body }`；
  - `context`：`{ app: { id }, storage: { get, set }, gateway: { chat } }`；
  - 返回值：`{ type: "html" | "text" | "json", body: string }`（页面内资源请使用相对路径）。
- **隔离与限制**：运行在独立子进程中（启用 Node `--permission --allow-fs-read=<file> --max-old-space-size=96`），挂载随机 48 位十六进制路径前缀的回环 HTTP 后端并附带严格 CSP（`default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`），限制单次请求 `256 KiB` / 响应 `1 MiB` / 16 并发 / 60 秒超时。
- **权限与存储**：必需权限为 `trusted-code`、`apps`、`http-backends`；可选权限 `browser` 提供单独授权的桌面端浏览器访问，`sqlite-store` 提供按应用 ID 隔离的键值存储（`<DATADIR>/applications/<sha256(id)>/app.sqlite`，单值上限 `256 KiB`）。
- **按模型网关授权**：默认无网关调用权限。可在 **高级 → 扩展** 打开该应用的设置，为其绑定一个专用 **API KEY** 并勾选 **允许的模型** 后，方可调用 `gateway.chat(model, messages)`；密钥保留在宿主侧，更新、回退或清空授权时自动撤回。

> 独立进程与 Node 权限模型用于缩小访问与故障影响，无法隔离所有恶意代码，请仅安装信任来源的应用。

## 分发扩展与市场清单

在左侧进入 **高级 → 扩展 → 安装**，市场弹窗默认仅展示 **可信应用（`application-v1` 与纯静态 App）**；勾选 **开发者选项（本地目录与旧版插件）** 后可显示旧版可执行插件并点击 **选择目录** 安装本地目录。

- **完整性与撤回校验**：市场清单与下载模块必须使用 HTTPS，且强制验证 64 位 SHA-256 `integrity` 摘要（下载及启动加载前均会校验）。市场顶层支持 `revokedSha256` 撤回列表，刷新目录后将阻止后续加载已撤回版本。
- **手动更新与回退**：更新同 ID 扩展需手动确认新版本与权限；miwu 会在本机保留 `previousRelease`，可在列表行点击回退按钮（`↶`）恢复上一版。更新或回退均会清空已绑定的应用网关授权。
- **本地目录分发**：可发布包含 `plugin.json`、入口 JS 文件及运行依赖的 ZIP 或 Git 仓库，用户解压后通过开发者选项选择目录安装；miwu 直接从所选目录加载，安装后请保留目录。

市场作者可参考 [JSON Schema](/schemas/plugin-marketplace.schema.json)。最小目录示例：

```text
marketplace/plugins.json
plugins/example-usage/index.cjs
```

`marketplace/plugins.json`：

```json
{
  "revokedSha256": [],
  "plugins": [
    {
      "id": "example-usage",
      "name": "Example account usage",
      "description": "Provider account usage connector",
      "module": "../plugins/example-usage/index.cjs",
      "integrity": "sha256-<digest>",
      "surfaces": { "apps": false, "gateway": false, "provider": true },
      "permissions": ["trusted-code", "provider-account-connectors"]
    }
  ]
}
```

- 清单与模块地址必须使用 HTTPS；模块相对路径以清单 URL 为基准，支持 `.cjs`、`.mjs`、`.js`。
- `module` 应是自包含构建产物：市场下载器只获取这个文件，不会安装 npm 依赖或相邻文件。多文件扩展请使用本地目录分发。
- 可使用 `shasum -a 256 index.cjs` 计算 `integrity` 摘要，修改模块后必须同步更新。
- `dependencies` 表示插件依赖（非 npm 依赖）；`apps` 可声明 `{ "id": "status", "name": "Status", "url": "/plugins/status" }`；`capabilities` 为描述字符串数组。
- 自建市场可在启动 miwu 前设置环境变量 `MIWU_PLUGIN_MARKETPLACE_URL` 指向自己的 HTTPS 清单地址。

### 桌面插件调用外部 CLI

桌面进程的 PATH 可能与终端不同。发现 CLI 时允许用户配置绝对路径，并检查可执行文件是否存在。对于已确认的 Node.js 入口脚本，可以用 `process.execPath` 执行，并在 Electron 宿主下传入 `ELECTRON_RUN_AS_NODE=1`；原生二进制应直接执行。使用 `execFile`/`spawn` 的参数数组，避免把凭据放进 shell 命令字符串或日志。
