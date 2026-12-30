---
title: Codex 接入与配置
pageTitle: Codex
eyebrow: 详细配置
lead: "把 Codex（CLI 与 ChatGPT 桌面应用）接入 miwu。"
---

## 适用场景

Codex 是 OpenAI 的编码 Agent。miwu 同时支持两种形态：

- **Codex CLI**：终端 Agent。
- **ChatGPT 应用**：桌面应用（更名后的 Codex 桌面应用）。

当你想让 Codex 走非 OpenAI 供应商、固定模型，或运行独立的 Codex/ChatGPT 实例时，使用本页。

> 第一次使用 miwu？请先接入供应商和模型。参见[接入供应商](/guides/provider/)与 [Agent 配置总览](/configuration/profiles/)。

## 前置条件

1. miwu Desktop 正在运行，且已配置至少一个供应商与模型。
2. 已安装 Codex CLI（`PATH` 中可用 `codex`），或已安装 ChatGPT 桌面应用。
3. 进入左侧 **工作台 → 配置**，在 **Agents** 列点击新增按钮（或点击已有档案卡片）。

## 创建配置

1. 在 **工作台 → 配置** 的 **Agents** 列点击新增按钮，选择 **Codex**。
2. 填写 **配置名称**（例如 `Codex - Work`）。
3. 选择 **生效范围** 与 **入口模式**。
4. 确认 **供应商 ID**、**供应商名称** 与 **Codex 模型**。
5. 只有本机环境有特殊要求时，再调整高级设置。
6. 若入口模式包含 App 且需要使用 AgentClaw，绑定一个 **机器人**。
7. **保存**，然后从 miwu 打开 Codex（终端按钮打开 CLI，播放按钮打开 ChatGPT）。

## 配置项详解

| 字段 | 如何配置 | 效果 |
| --- | --- | --- |
| Agent | 选择 **Codex** | 在 miwu 中创建 Codex 启动入口。 |
| 配置名称 | 自由文本，例如 `Codex - Work` | 标识该配置。桌面端命令使用 `miwu-app "<名称>"`，CLI 命令使用 `miwu "<名称>"`。 |
| 启用 | 开关 | 关闭的配置不会被应用，也不会出现在启动入口。 |
| 生效范围 | `仅从 miwu 打开时生效` / `系统默认` | 仅影响从 miwu 打开的 Codex，或作为系统默认 Codex 配置。同一 Agent 只允许一个启用的系统默认配置。 |
| 入口模式 | `CLI 与 APP` / `仅 CLI` / `仅 App` | 提供哪些启动入口（终端命令和/或 ChatGPT 应用）。 |
| 供应商 ID | 字母、数字、`.`、`_`、`-`；默认 `miwu` | 当前 Codex 配置使用的供应商引用，请保持稳定。 |
| 供应商名称 | 自由文本；默认 `miwu` | 在 Codex 中显示的名称。 |
| Codex 模型 | 供应商模型或 Fusion 模型 | Codex 默认模型。留空时 miwu 使用第一个可用默认模型。 |
| 显示全部会话 | 开关 | 让 Codex 列出全部会话。 |
| 配置文件 | 路径 | 用于系统默认 Codex 配置。 |
| Codex CLI 路径 | 可选，`codex` 可执行文件绝对路径 | 仅当 Codex 不在 `PATH` 时填写。 |
| 配置目录 | 可选目录 | 系统默认配置优先使用此目录下的 `config.toml`。留空时可单独指定配置文件路径。 |
| Codex 原生生图 | 高级设置中的开关 | 使用图片生成供应商启用 Codex 生图。 |
| 远端 Codex CLI | 高级设置中的开关，默认关闭 | 在 miwu 中按需预览账号额度和私有插件目录。可另外启用 ChatGPT 应用内查询。 |
| 生图模型 | 启用原生生图后显示 | 为生图和图片编辑选择供应商与模型。默认使用 Codex 的 `gpt-image-2`。供应商须返回 Base64 图片。 |
| 环境变量 | 键值对 | 可选高级设置；普通使用保持为空。 |
| 机器人 | 选择已保存的机器人（仅 App 入口） | 把一个 AgentClaw IM 机器人绑定到 ChatGPT 应用入口。 |

## 打开与使用

- **CLI**：在桌面端点击终端按钮，运行复制出的命令：
  ```text
  miwu-app "Codex - Work"
  ```
  CLI请执行：
  ```text
  miwu "Codex - Work"
  ```
- **App**：点击播放按钮，用该配置的模型和供应商打开 ChatGPT。再次打开同一配置会激活已有窗口。

## 输入框预测

从 miwu 打开 Codex 桌面应用，在设置中开启「显示预测消息」。普通对话结束或重新打开时，输入框留空即可看到可用的追问建议。计划模式、临时对话或模型没有给出建议时，输入框会保持空白。共享登录账号还受账号功能开关和采样率影响。

生成建议会额外调用一次当前线程的模型，可能消耗供应商额度。切换模型后，预测跟随新模型的网关路由。保留原有的供应商 ID 和密钥即可，无需把 `model_provider` 改为 `openai`。升级后请完全退出原实例，再从 miwu 打开。

## 桌面应用中的供应商用量

在 miwu 托管的独立 Codex 配置中，CLI 中间件按线程记录应用确认的模型。输入框的供应商额度查询走 `account/rateLimits/read`，侧栏用量菜单通过本地 `/wham/usage` 接口读取最近确认的模型。两者复用供应商额度查询和缓存，Fusion 模型使用底层供应商。全局共享账号保留原生用量。

是否显示菜单、圆环和提醒取决于客户端版本与功能开关。仅在界面中切换模型时，用量可能要等到应用提交线程设置或开始下一轮对话后才会更新。供应商用量无需调试端口，也不会修改页面。升级后请从 miwu 重新打开已运行的实例。

输入框的美元支出上限需要供应商提供可计算的用量、上限和重置时间。缺少兼容数据、存在多份凭据或本地服务不可用时，CLI 保留原生处理。侧栏菜单可分别列出不同凭据的余额、原币种、次数和重置时间。未知余额不会按零显示。

## 通过 Gateway 查看 Dot 和 Skydive

在远端 Codex Gateway 为当前用户启用 `skydive` 服务绑定。使用 miwu 管理的独立 Codex App 供应商配置，在**环境变量**中增加以下两项，然后完全退出并重新打开该实例。

```ini
MIWU_CODEX_GATEWAY_URL=https://gateway.example.com
MIWU_CODEX_GATEWAY_AUTH_FILE=/absolute/path/to/codex-gateway.json
```

在本机创建仅本人可读的凭证文件，地址须与配置完全一致。使用 Gateway 为该用户签发的下游令牌。请勿填入 CLI 登录凭证、WebSocket 令牌或供应商密钥。

```json
{"url":"https://gateway.example.com","token":"<gateway-user-token>"}
```

远端地址须使用 HTTPS，填写源地址即可，不带路径、查询参数或片段。回环地址也支持 HTTP。该功能独立于远端 CLI 开关，默认关闭，不用于全局账号或纯 CLI 配置。

打开原生用量菜单可查看主 Dot 是否可用、Skydive 开关、节日活动和独立额度。随应用的用量查询刷新，只读请求固定为 `GET /v1/skydive/status`。独立额度未提供时不会用通用额度推算。网关不可用时菜单移除相应条目。该查询不读取 Dot 详情、启动 Skydive 或改变模型路由。

### 将真实数据接入原生 Dot 和 Skydive

更新 Gateway 和 Edge，在服务端 `[users.alice.skydive.desktop]` 下加入 `native_reads = true`，将 alice 替换为实际用户。该用户的所有 Gateway 令牌都将获得 Dot 资料读取权限，请为每个账号使用独立的 Gateway 用户。

在上述供应商配置的环境变量中另加 `MIWU_CODEX_GATEWAY_NATIVE=1`，重新应用配置以更新 CLI 中间件，完全退出并从 miwu 重新打开该 App。每次启动单独授权，miwu 进程重启后也需要重开受管实例。关闭任一侧的开关可停止原生转发。

| App 请求 | Gateway 只读接口 |
| --- | --- |
| 账号清单中的 Dot 权限 | `GET /v1/skydive/access` |
| `POST /wham/statsig/bootstrap` | `GET /v1/skydive/bootstrap` |
| `GET /tbo` | `GET /v1/skydive/dots` |
| `GET /tbo/primary` | `GET /v1/skydive/primary` |
| `GET /wham/onboarding/context` | `GET /v1/skydive/onboarding` |
| `GET /tbo/{id}` | `GET /v1/skydive/primary` |
| `GET /tbo/by-thread/{id}` | `GET /v1/skydive/primary` |
| `GET /tbo/{id}/threads` | `GET /v1/skydive/threads` |
| `GET /messaging/rooms/{id}` | `GET /v1/skydive/room` |
| `GET /messaging/rooms/{id}/messages` | `GET /v1/skydive/messages` |
| `GET /tbo/{id}/activity/topics` | `GET /v1/skydive/activity` |
| `GET /tbo/{id}/environment/status` | `GET /v1/skydive/environment` |
| `GET /tbo/{id}/channels/slack` | `GET /v1/skydive/slack-status` |

App 使用本地虚拟身份和服务端实际评估的开关。展示首批最多十个 Dot。关联资源仅限主 Dot，包括线程 ID、房间成员资料、最近 25 项活动的标题和状态、环境状态及 Slack 连接状态。桌面引导使用远端真实完成状态，Skydive 独立窗口会自行检查 ChatGPT 登录状态。网关提供功能开关和额度，无法代替登录。活动标题和成员资料可能包含隐私信息。不会转发写操作或 Skydive 执行请求。模型继续使用原供应商。桌面开关标识基于 26.1218.51550，升级后可能需要重新核对。

### 只读查看主 Dot 历史消息

默认关闭。保留上面的原生读取设置，在同一服务端配置段增加 `native_messages = true`，在供应商环境变量中增加 `MIWU_CODEX_GATEWAY_MESSAGES=1`。重新加载网关配置，重新应用供应商配置并重开受管实例。**该 Gateway 用户的所有密钥都能读取主 Dot 的私密消息正文**，仅向可信客户端开放。

每页最多读取 32 条记录，过滤已删除消息、非文本内容和附件。可用 `before` 向前翻页。应用请求 `after` 时，miwu 在最新一页中查找该消息并返回后续记录。若该消息已不在这一页，则返回最新一页。

应用通过 `GET /celsius/ws/user` 获取当前实例的本地加密 WebSocket 地址。订阅成功后，miwu 每 15 秒检查一次新消息。部分客户端的内容安全策略会阻止本地 WebSocket，例如 ChatGPT 26.1218.51550。这时依靠应用在 Dot 页面可见时发起的 HTTPS 刷新，可能出现“重新连接”提示或更新延迟。miwu 不发送消息、在线状态或已读回执。

开启原生读取后，miwu 从当前窗口和配套 CLI 的初始化结果中提取客户端名称与版本，供 Gateway 检查。请求使用独立的网关令牌，不转发窗口的 Cookie、虚拟令牌或账号 ID。

| Gateway 返回值 | 排查方法 |
| --- | --- |
| `401` | 核对认证文件中的地址和下游令牌是否有效。 |
| `403 Codex client required` | 更新 miwu 并重新应用供应商配置，完全退出该实例后重新打开，让 CLI 和窗口重新初始化。 |
| `403 service not enabled for user` | 检查所用令牌对应的网关用户是否已在各服务节点绑定 `skydive`。 |
| `403 native reads disabled` | 检查该用户的 `native_reads` 开关。历史消息还需要 `native_messages`。 |

## 查询远端 Codex 账号和私有插件

在已用 ChatGPT 登录 Codex 的服务器上，以同一用户启动 [Codex App Server](https://learn.chatgpt.com/docs/app-server)。以下示例只监听服务器本机的回环地址。

```sh
codex app-server --listen ws://127.0.0.1:4500
```

在运行 miwu 后端的机器上建立 SSH 隧道。将 `devbox` 换成服务器的 SSH 地址。使用 Web 管理端时，隧道应建在 miwu 服务所在的机器上。

```sh
ssh -N -L 127.0.0.1:4500:127.0.0.1:4500 devbox
```

1. 在 **工作台 → 配置 → Codex（Agent 检查器）** 中启用 **远端 Codex CLI**，填写 `ws://127.0.0.1:4500`。直连远端请使用 `wss://`。地址中不能带账号、密码、查询参数或片段。
2. 如果服务端启用了 WebSocket 认证，在令牌框中输入该服务的连接令牌，无需添加 `Bearer` 前缀。请勿输入 ChatGPT 登录凭据。预览令牌不随配置保存，关闭查询面板或更换地址会清空令牌。
3. 点击 **查询远端 CLI**。保存后也可以从配置卡片查询。可查看额度窗口、重置时间、可用的信用余额，以及我创建的、分享给我的、工作区目录和插件共享记录。各项结果取决于远端 CLI 版本和账号权限。

miwu 手动预览最多等待 7 秒，保留已成功返回的结果。查询不会发送本机文件、路径或会话，不会安装插件或更改 ChatGPT 应用的登录状态。远端离线时可以照常启动和使用本地 Codex，模型仍走 miwu，供应商用量独立显示。

> App Server 还支持执行操作。请勿将未认证的服务暴露到公网。在多人共用的主机上也建议启用 `--ws-auth capability-token --ws-token-file /path/to/token`，并限制令牌文件的读取权限。

### 在 ChatGPT 应用中使用

选择包含 App 的入口模式，在远端地址下方打开 **在 ChatGPT 中查询远端额度和私有插件目录**。保存配置并从 miwu 重新启动该 ChatGPT 实例。开关默认关闭，已有预览配置不会自动转发。启动脚本使用的 Node.js 需要提供内置 WebSocket。

如需 WebSocket 认证，在运行 ChatGPT 的本机创建只有本人可读的 JSON 文件，并在该配置的 **环境变量** 中把 `MIWU_CODEX_REMOTE_CLI_AUTH_FILE` 设为文件的绝对路径。文件中的地址须与配置完全一致。将示例中的令牌替换为服务端的 WebSocket 连接令牌。

```json
{"url":"ws://127.0.0.1:4500","token":"REPLACE_WITH_WS_TOKEN"}
```

| ChatGPT 发出的请求 | miwu 的处理 |
| --- | --- |
| 账号级 `account/rateLimits/read` | 从远端读取额度窗口和余额。线程、供应商及后台自动化的额度检查留在本机。 |
| `plugin/list` 仅包含我创建的、分享给我的或工作区目录 | 只发送目录分类和主动刷新标志。公共、本地或混合目录沿用本地流程。 |
| `plugin/share/list` | 读取共享列表。远端安装状态和文件路径不会用于本机。 |
| `plugin/search`，范围为 `personal` 或 `workspace` | 发送搜索词、范围和分页参数，去掉本地工作目录。全局搜索和未指定范围的请求留在本机。 |
| `plugin/read`，指定私有远端目录和插件名 | 只读取详情。指定了本地目录路径的请求由本机处理。 |

连接按请求建立。默认 3 秒内没有响应就回退，连接失败后 5 秒内直接走本机，之后有新请求再尝试连接。私有目录回退时可能为空。可通过配置环境变量 `MIWU_CODEX_REMOTE_CLI_TIMEOUT_MS` 调整等待时间，上限 7000 毫秒。

### 在用量页和插件页查看远端数据

保持 miwu 桌面端运行，在从 miwu 启动的 ChatGPT 窗口中打开以下页面。无需展开侧栏或寻找额外入口。

- **设置 → 用量 → 总览** 使用远端 Codex 账号的主、次额度窗口。应用按自身规则显示剩余额度和重置时间。打开原生用量菜单可查看标为“远端 Codex”的额度明细和信用余额。miwu 供应商的余额、模型路由和可用性判断仍由本机维护。
- **插件** 页沿用原生目录、卡片和分页。进入个人或工作区目录，在应用的搜索框中输入名称、简介、开发者、分类或版本。miwu 在本机匹配已加载的条目。原生私有搜索请求会按上表转发。公共市场和本地已安装列表保持原样。
- 点击卡片进入原生详情页，查看简介、技能、应用和 MCP 服务器名称。单次详情请求失败时可继续查看目录摘要。远端插件不会被标为本机已安装，查看详情也不会接入远端工具。

应用按自身规则刷新额度和目录。在托管的独立实例中，直接访问 `/ps/plugins/*` 的目录页通过本地 HTTPS 服务读取远端 CLI 的私有目录。miwu 缓存目录约一分钟，在本机完成搜索和分页。只有当前目录中有有效服务 ID 的插件才能读取详情。全局共享账号保留原生 HTTP 接口。部分目录不可用时，其余结果继续显示。更改地址、认证文件路径或开关后，请退出该实例并从 miwu 重新打开。

miwu 启动 Codex 时不会开启远程调试端口或注入页面脚本。可见目录仍取决于应用版本、登录状态和工作区权限。若应用未提供某个目录或远端缺少有效的插件服务 ID，可在 miwu 配置卡片中预览目录。miwu 不会转发安装、启用、发布、共享变更、额度重置或工具调用。

## 原生生图与图片编辑

1. 添加支持 Images API 且能返回 Base64 图片的供应商。 [接入供应商](/guides/provider/)
2. 在 **工作台 → 配置** 点击 Codex 档案打开 **Agent 检查器**，打开 **Codex 原生生图**。
3. 在 **生图模型** 中选择供应商和模型。使用默认模型时，选择 **Codex 默认（gpt-image-2）**。
4. 保存并从 miwu 重新打开 Codex。可以直接请求生成图片，或附上图片并让 Codex 编辑。

生图模型同时用于生成和编辑。需要透明背景或 GIF 输出时，请选择支持相应输出的图片模型。这项集成中的 Grok Imagine 暂不支持这两种输出。

## 多实例

需要不同模型或供应商时，创建多个 Codex 配置即可。

## AgentClaw（机器人）

绑定机器人并从 miwu 打开 ChatGPT 后，ChatGPT 可以把会话接入所选 IM 通道。完整 IM 设置见 [AgentClaw](/agentclaw/)。

## 验证

1. 从 miwu 打开 Codex。
2. 发送一条消息，确认能正常回复。
3. 在 **工作台 → 诊断 → 请求** 开启请求日志，并确认请求经过了网关。
4. 在 CLI 中确认当前使用的就是配置的模型。

## 常见问题

- **请求绕过了 miwu**：确认配置已 **启用**，且你是从 miwu 打开 Codex；除非范围是 **系统默认**，否则直接打开的 Codex 不受影响。
- **ChatGPT 一直要求登录**：正常登录 ChatGPT 后，再从 miwu 重新打开。
- **供应商 ID 被拒**：只使用字母、数字、点、下划线或连字符，并在多次保存间保持稳定。
- **App 中模型不对**：检查 **Codex 模型** 字段；留空时 miwu 会回退到第一个可用默认模型。
- **App 提示缺少 application network requirements**：更新 miwu 后重新打开 App。miwu 会向 Codex App 明确声明该入口不需要额外的应用网络域名。
- **已允许写入但任务仍显示只读**：沙箱模式与审批方式是两项独立设置；聊天中输入“允许写入”不会切换沙箱。请在任务权限中选择 **工作区可写**。miwu 会保留 Codex App 中选择的审批人；**Approve for me** 只会改变符合条件的审批请求由谁审查，不会扩大沙箱边界。

## 账号归属与旧配置迁移

“仅从 miwu 打开”的配置使用隔离身份及本地文件凭据存储。旧版复制到 miwu 托管目录中的 ChatGPT 登录文件会被移为同目录下的 `auth.json.miwu-legacy-<id>`，miwu 不会复用其中的 refresh token。对于 miwu 配置目录以外的自定义 home，请选择独立的托管目录实现隔离，或使用系统默认作用范围共享账号；miwu 不会接管外部目录中的登录文件。

系统默认配置共享原生账号的凭据归属。miwu 为账号 RPC 读取文件存储中最新的凭据，保持正在执行的请求所属账号不变，并补齐账号路由信息。桌面账号请求走原生后端，不经过隔离身份的本机响应服务。认证与刷新仍由 Codex 管理。如果旧 refresh token 已失效，需要在官方客户端重新登录一次；迁移文件无法恢复已失效的 token。
