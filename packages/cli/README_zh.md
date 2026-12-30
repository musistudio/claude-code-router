# miwu CLI

[English](README.md) · [完整文档](https://miwudesk.top/) · [GitHub](https://github.com/musistudio/miwu)

`@musistudio/miwu` 是 miwu 的 Node.js 发行版，无需 Electron 即可通过 `miwu` 命令提供浏览器管理界面、原生 RestAI 模型网关、供应商/配置方案/路由/miwu Cloud 管理以及本机 Agent 启动能力。

CLI 适合终端与无桌面服务器环境；如需系统托盘、桌面通知、应用自动更新或桌面专属浏览器集成，请使用桌面应用。

## 环境要求与安装

- Node.js 22.16 及以上的 22.x 版本或 Node.js 24+（使用内置 `node:sqlite`）
- 一个可用的上游模型供应商，或本机已登录且可导入的 Agent 账号
- 使用 Agent 启动命令时，本机需已安装对应 Agent

全局安装或升级：

```sh
npm install -g @musistudio/miwu@latest
miwu --help
```

npm 包提供 `miwu` 命令。桌面版提供 `miwu-app` 命令并处理 `miwu://` 链接。

升级前请备份原配置目录。新版默认读取 `~/.miwu`（Windows 为 `%APPDATA%\miwu`），不会自动移动原目录。请同步更新启动脚本、以 `MIWU_` 开头的环境变量和 Docker 卷挂载。

卸载（不会删除本地配置和数据库）：

```sh
npm uninstall -g @musistudio/miwu
```

## 让 AI 使用桌面端自带的 CLI

首次启动桌面端后，打开 **设置 → 通用 → 让 AI 使用 miwu**，点击 **复制提示词**，交给能访问本机终端的 AI。提示词会引导 AI 按需查阅帮助，并包含命令的完整路径，即使 AI 没有继承新终端的 PATH 也能运行。桌面版用内置 Electron 执行 `miwu-app`，无需安装 Node.js 或 npm 包。

macOS 和 Linux 可以直接运行：

```sh
"$HOME/.miwu/bin/miwu-app" help --json
```

Windows PowerShell 使用：

```powershell
& "$env:APPDATA\miwu\bin\miwu-app.cmd" help --json
```

可以给 AI 这样的指令：

> 先用上面的命令查看可用操作。检查已有供应商、模型和 Agent，创建名为 Review 的 miwu 隔离 Codex 档案。先用 --dry-run 检查，再保存并用 agent get 验证。不要显示密钥或改动全局配置。

先运行 `help --json`，从 `groups` 选择命令组，后续调用使用 `executable` 给出的路径。例如，`help agent --json` 列出配置档相关命令，`help agent add --json` 的 `data.schema` 给出 `--data` 可用字段。按桌面任务查找时，从 `help desktop --json` 开始。用 `help rpc list --json` 列出方法，或用 `help rpc <method> --json` 查看单个方法的参数。依赖原完整目录的脚本可改用 `help --full --json`。

下文使用 `miwu`。仅安装桌面端时，把它替换为 `miwu-app` 或提示词中的完整路径。两者优先连接同一用户、同一配置目录下的桌面端，其次连接运行中的 CLI 服务。两者都没启动时可离线编辑配置，下次启动时生效。用 `gateway status` 查看实际连接对象。桌面端与 CLI 通过本地套接字或 Windows 命名管道通信，使用桌面端无需启动 Web 管理服务。

## 用命令配置供应商、模型和 Agent

以下示例假定已设置环境变量 `UPSTREAM_KEY`。把示例地址、模型 ID 和供应商名替换成实际值。重名供应商会自动添加数字后缀，请使用返回的名称。

```sh
miwu provider list
miwu provider presets
printf '%s' "$UPSTREAM_KEY" | miwu provider add --url https://api.example.org/v1 --name lab --model first --stdin
miwu model add lab org/second --data '{"contextWindow":128000}'
miwu model list lab
miwu agent types
miwu agent add codex --name Review --model lab/org/second --dry-run
miwu agent add codex --name Review --model lab/org/second
miwu agent get Review
miwu agent update Review --model lab/first
miwu gateway status
```

* `provider local` 列出可导入的本机账号，`provider import-local <id>` 接入账号。`provider probe lab --mode models` 使用已保存的凭据访问上游。连通性测试可能产生费用。
* `agent` 和 `profile` 是别名。新档案默认使用 `miwu` 隔离范围。用 `agent apply --confirm` 写入已启用档案的实际文件，包括全局配置。启动网关、打开 Agent 或在运行中修改网关密钥也可能同步档案文件。用 `agent open Review cli` 通过运行中的服务启动，或用 `run Review -- <参数>` 直接启动。档案名与命令冲突时也使用 `run`。
* `key add --name Build` 创建网关客户端密钥。通过 `key list` 查看 ID，`key update <id> --data '{"limits":{"rpm":30}}'` 设置限额。管理命令默认隐藏凭据，只有确实需要明文时才使用 `--show-secrets`。日志、备份和自定义字段可能包含敏感内容。

## 让 AI 按桌面功能查找命令

运行 `miwu help desktop --json` 列出主题。选择主题后，`usage` 给出操作步骤，`fields` 列出涉及的设置，`methods` 列出可调用的方法。接着用 `miwu help rpc <方法名> --json` 查看参数结构和调用示例。把 `method.argv` 作为参数数组交给 `executable`，运行前用实际 ID、地址和路径替换示例值。检查 `requires`、`confirm` 和当前版本的 `features`。涉及登录、授权和扫码时，由账号持有人确认。

| 桌面功能 | 帮助主题 | 可执行的操作 |
| --- | --- | --- |
| 概览和诊断 | `overview`、`diagnostics` | 用量与费用、余额、组件、请求正文、会话与工具调用 |
| 供应商和模型 | `providers` | 导入本机账号或清单、刷新模型、检查引用、禁用前替换目标 |
| Agent | `agents` | 配置模型和环境变量、查看全局文件、获取启动命令、恢复接管 |
| 路由和 Fusion | `routing`、`fusion` | 全局或档案规则排序、改写和降级、脚本测试、工具挂载、配置方案 |
| 密钥、MCP 工具和扩展 | `keys`、`toolhub`、`extensions` | 轮换密钥、调整限额、管理 MCP 服务与内置工具、安装和回退扩展 |
| 设置 | `general`、`tray`、`bots` | 网关、代理、主题、语言、备份、托盘、Bot 绑定和登录 |
| 浏览器、云端和窗口 | `browser`、`cloud`、`window` | 标签页、账号导入、同步、共享、页面切换、PNG 导出和更新 |

```sh
miwu help desktop routing --json
miwu help rule add --json
miwu rule list --agent Review
miwu provider references lab
miwu help desktop diagnostics --json
miwu help rpc getRequestLogs --json
miwu help config schema BotGatewayRuntimeConfig --json
miwu help desktop window --json
```

## 供应商余额、概览面板和托盘

用 `miwu balance list` 查供应商、内置预设及凭据 ID。已有预设时，先用 `miwu balance enable DeepSeek --show both --dry-run` 预览，核对接口后将 `--dry-run` 改成 `--confirm`。把 `DeepSeek` 换成实际供应商名称。

自定义接口时，把示例地址换成供应商提供的地址。`test` 会发送请求，默认把已保存的密钥作为 Bearer 凭据发给同源地址。公开接口可用 `--auth none`。先确认目标可信，按返回的字段路径测试映射，确认 `meters` 数值正确后再保存。

```sh
miwu help balance add --json
miwu balance test lab --endpoint https://api.example.org/balance --confirm
miwu balance test lab --endpoint https://api.example.org/balance --remaining '$.data.left' --limit '$.data.total' --unit CNY --confirm
miwu balance add lab --endpoint https://api.example.org/balance --remaining '$.data.left' --limit '$.data.total' --unit CNY --show both --dry-run
miwu balance add lab --endpoint https://api.example.org/balance --remaining '$.data.left' --limit '$.data.total' --unit CNY --show both --confirm
miwu balance refresh lab
```

`--show both` 将账户加入概览和托盘，保留其他账户。单独设置某个凭据时加 `--credential <id>`，恢复继承用 `balance inherit`。查询结果里的 `selector` 用于卡片筛选。

```sh
miwu overview list
miwu overview update account-balance --size 2:2 --variant compact --providers lab
miwu tray types
miwu tray preset balanced --dry-run
miwu tray preset balanced --confirm
miwu tray update account --variant arc
miwu tray set --tokens true --token-rate true --style compact
miwu tray list
```

余额面板使用 `cards` 时跟随托盘样式，指定其他样式可单独显示。`--providers` 会替换筛选条件，`overview show lab` 和 `tray show lab` 只追加账户。

### 自定义概览布局

在 **概览** 中，图表和余额卡片共用四列网格。鼠标悬停后拖动顶部手柄到目标组件，松开即保存顺序。拖动右下角调整宽高，按 Esc 取消。也可以用 Tab 聚焦手柄，再按方向键移动或缩放。窄窗口按同一顺序排成单列。

打开 **自定义布局** 可添加图表或账户余额，调整样式、筛选账户、隐藏或删除组件。多账户面板可用 **拆分余额卡片** 变成独立卡片，之后可逐张插到图表之间。拆分后是固定的账户列表，不会自动加入新账户。弹窗里的修改需要点击 **保存布局**。

仅安装桌面端时，把 `miwu` 换成设置页显示的 `miwu-app` 路径。运行 `miwu overview list` 读取统一顺序 `layout` 和版本号 `configRevision`。位置从 0 开始，包含隐藏项。`charts` 和 `widgets` 提供每个 ID 的具体设置。

```bash
miwu help overview --json
miwu overview list
miwu overview update account-balance --size 2:2 --position 1
miwu overview add model-mix --id token-share --metric tokens --variant donut --size 2:2 --position 2
miwu overview move token-share 0
miwu overview update request-heatmap --dimension provider --variant flat --size 4:2
miwu overview disable token-share
miwu overview enable token-share
miwu overview remove token-share --confirm
```

**批量调整**时，编辑 `list` 返回的 `layout` 数组并用 `miwu overview layout @layout.json --dry-run` 预览。每个 ID 必须且只能出现一次。数组可以混用 ID 字符串与 `{"id":"account-balance","size":"2:1"}` 对象。宽高各为 1 到 4，未筛选的紧凑余额面板最小为 `2:2`。省略尺寸则保留原值。确认后去掉 `--dry-run`，加上 `--revision <configRevision>` 防止覆盖并发修改。

`overview split account-balance --providers '["lab","other"]' --confirm` 将面板拆成两张卡片，使用 `balance list` 中的实际账户标识替换示例。`--order` 只影响面板内部的账户顺序。`overview reset-charts --confirm` 仅重置图表，`overview reset --confirm` 恢复整个默认布局，两者均保留统计数据。

## 开发、安装和调试插件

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

## 查询参数并执行高级操作

```sh
miwu help agent add --json
miwu config schema ProfileConfig
miwu config get Router
miwu config patch '{"observability":{"requestLogs":true}}' --dry-run
miwu config set Router.fallback.retryCount 2
miwu rpc list
miwu rpc describe getRequestLogs
miwu rpc call getRequestLogs '[{"page":1,"pageSize":10}]'
miwu rpc call getUsageStats '["24h"]'
```

`config schema` 返回设置结构，包含路由、虚拟模型、MCP、按需发现、扩展、Bot 和托盘。用 `config get` 查看当前值，`patch` 递归合并对象并替换数组，`set` 修改单个字段，`append` 追加数组元素，`unset --confirm` 删除可选字段或元素。路径区分大小写，数组从 0 开始。按索引写入前可传 `--revision <configRevision>` 防止并发覆盖。不要把脱敏输出整份写回。

管理命令向标准输出写 JSON。JSON 参数支持内联、`@文件` 或 `-` 标准输入。用 `--json` 可从标准错误最后一行读取 JSON 错误，失败时退出码非零。`rpc call` 接收位置参数数组，`rpc describe` 标明参数和确认要求。`local` 可离线调用，`runtime` 需要桌面端或 CLI 服务，`desktop` 需要打开桌面端。授权登录、系统文件选择等操作仍可能需要人工交互。

## 快速开始

启动后台服务并打开管理界面：

```sh
miwu ui
```

然后：

1. 在 **工作台 → 配置** 接入供应商与模型（或通过 `miwu add` / `miwu scan`）。
2. 在 **高级 → API KEY** 创建 miwu 客户端访问密钥。
3. 按需配置路由规则或应用配置方案，使用 **路由预演** 或 `miwu routing explain` 核对命中结果。
4. 在顶部标题栏确认网关运行中。默认网关地址 `http://127.0.0.1:3456`，管理界面默认 `http://127.0.0.1:3458`。

管理 Token（`miwu_web_token`）保护浏览器 UI 与 RPC；miwu 客户端 API Key 验证发往模型网关的请求。

## 服务命令

| 命令 | 行为 |
| --- | --- |
| `miwu start` | 启动（或复用）后台管理服务与网关，并打印带认证参数的管理 URL。 |
| `miwu ui` | 复用或启动后台服务并自动打开浏览器管理界面（默认 `--open`）。 |
| `miwu serve`（别名 `miwu web`） | 前台运行并响应 `SIGINT`/`SIGTERM`（传入 `--daemon` 可转后台）。 |
| `miwu stop` | 停止由 `miwu start` 或 `miwu ui` 启动的后台服务。 |

`start`、`ui`、`serve` 通用选项：

```text
[--daemon] [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]
```

首选端口被占用时会自动顺延并打印实际 URL；修改后台服务的监听参数前请先运行 `miwu stop`。

## 供应商命令

```sh
# 扫描本机推理服务（Ollama、LM Studio、vLLM、llama.cpp、MLX、SGLang）
miwu scan [--import]

# 扫描环境变量、Shell 配置、.env、Continue 与 Aider 凭据
miwu scan --credentials [--import]

# 预览本机供应商，使用 --file 读取其他位置的配置
miwu scan --from cc-switch --json
miwu scan --from magpie --file ./providers.json --json

# 用预览返回的 ID 导入一项。省略 --id 会导入全部新供应商
miwu scan --from cc-switch --id <candidate-id> --import
miwu scan --from magpie --file ./providers.json --import

# 通过预设、URL、粘贴文本或标准输入添加供应商
miwu add [preset|url|input] [api-key] \
  [--url <url>] [--key <key>|--stdin] \
  [--name <name>] [--model <ids>] \
  [--protocol <protocol>] [--for <agent>]

# 从 cURL 命令直接导入供应商
miwu import-curl [curl-command] [--for <agent>] [--url <url>] [--key <key>|--stdin] [--name <name>] [--model <ids>] [--protocol <protocol>]
```

`--protocol` 支持：`openai_chat_completions`、`openai_responses`、`anthropic_messages`、`gemini_generate_content`、`gemini_interactions`。

## 配置方案、回滚与路由预演命令

以下命令均向标准输出打印格式化 JSON（`-` 表示从标准输入读取）：

```sh
miwu capabilities
miwu schema
miwu recipe catalog
miwu recipe inspect <file>
miwu recipe validate <file> [--bind key=value ...]
miwu recipe preview <file> [--bind key=value ...]
miwu recipe apply <file> --token <preview.token> [--bind key=value ...]
miwu recipe export <provider|routing|virtual-model|profile> [name-or-id]

miwu config diff <file> [--bind key=value ...]
miwu config rollback --token <capabilities.undo>

miwu routing simulate <body.json> [--path <endpoint>] [--profile <id>] [--recipe <file>] [--bind key=value ...]
miwu routing explain  <body.json> [--path <endpoint>] [--profile <id>] [--recipe <file>] [--bind key=value ...]
```

## miwu Cloud

使用 `miwu cloud server [origin|--default]` 查看或设置可信 Cloud 地址（`MIWU_CLOUD_URL` 优先级更高，与桌面端共用）。

```sh
# 登录、2FA 与设备管理
miwu cloud login [github|google] [--no-browser]
miwu cloud login --admin <email>
miwu cloud login --device
miwu cloud logout
miwu cloud status
miwu cloud devices
miwu cloud remove-device <device-id>

# Stripe 充值与托管云端模型
miwu cloud models
miwu cloud topup <amount> <USD|CNY> [--no-browser]
miwu cloud order <id>
miwu cloud connect [model ...]
miwu cloud test <model> --confirm
miwu cloud revoke <key-id>

# AES-256-GCM 端到端加密同步与本地备份恢复
miwu cloud keygen
miwu cloud push [--replace]
miwu cloud pull [--replace]
miwu cloud sync
miwu cloud restore
miwu cloud reset-sync --confirm

# 个人设备组网（共享本机直连 RestAI 模型，仅 /v1/chat/completions）
miwu cloud network [status]
miwu cloud network key --confirm
miwu cloud network start <provider/model ...> [--market | --invite email[,email...]] [--concurrency N] [--max-requests N] [--max-output-tokens N]
miwu cloud network market
miwu cloud network add <share-id>
miwu cloud network accept
miwu cloud network usage
miwu cloud network revoke --confirm
```

## Agent 配置启动

按名称或 ID 启动已启用的 Agent 档案：

```text
miwu <配置名称或 ID> [cli|app] [-- <Agent 参数>]
```

- `--cli` 与 `--app` 可替代位置参数 `cli` / `app`；Agent 自身参数放在 `--` 之后。
- **CLI + App**：`claude-code`、`codex`、`antigravity`、`opencode`（注：OpenCode App 需通过 miwu 桌面端打开）。
- **仅 CLI**：`grok`、`kimi`、`kilo`、`pi`。
- **仅 App**：`zcode`、`workbuddy`、`claude-design`（注：Claude Design 仅可在 miwu 桌面端打开）。
- **不支持追加 Agent 参数**：`zcode`、`claude-code`（App 模式）与 `antigravity`（App 模式）。
- **自动启动临时共享网关**：`antigravity`、`grok`、`kimi` 与 `pi` 在 CLI 模式下可自动拉起临时网关，并在最后一个受管会话退出后关闭。

桌面应用安装对应的 `miwu-app` 命令，与 `miwu` 共用同一配置目录。

## 配置与运行文件

| 平台 | 配置目录 |
| --- | --- |
| macOS / Linux | `~/.miwu` |
| Windows | `%APPDATA%\miwu` |

主要文件：`config.sqlite`、`app-data/`（`usage.sqlite`、`request-logs.sqlite`、`context-archive.sqlite`、`certs/`）、`service.json`、`profiles/`、`bin/`、`cloud/`。不要在运行期直接复制活跃 SQLite 文件，优先使用 **设置 → 通用 → 导出数据** 或先停止 miwu。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `MIWU_WEB_HOST`、`MIWU_WEB_PORT`、`MIWU_WEB_AUTH_TOKEN` | 管理服务默认监听地址、端口与固定认证 Token |
| `MIWU_PUBLIC_BASE_URL`、`MIWU_WEB_ALLOWED_ORIGINS` | 可信公开来源与额外允许的浏览器 Origin |
| `MIWU_RESTAI_BIN`、`MIWU_MODEL_CATALOG_PATH`、`MIWU_MODEL_CATALOG_URL`、`MIWU_RECIPE_CATALOG_URL`、`MIWU_PLUGIN_MARKETPLACE_URL`、`MIWU_RAW_TRACE_ENABLED` | 原生 RestAI 路径、目录地址覆盖与原始追踪开关 |
| `MIWU_CLOUD_URL`、`MIWU_CLOUD_DEVICE_NAME`、`MIWU_CLOUD_ADMIN_PASSWORD`、`MIWU_CLOUD_LOGIN_CODE`、`MIWU_CLOUD_MFA_CODE`、`MIWU_CLOUD_SYNC_KEY` | miwu Cloud 地址、设备名与非交互登录/同步输入 |
| `HTTP_PROXY`、`HTTPS_PROXY`、`NO_PROXY` | 上游请求代理设置 |
| `MIWU_INTERNAL_HOME_DIR`、`MIWU_INTERNAL_APP_DATA_DIR`、`MIWU_INTERNAL_USER_DATA_DIR`、`MIWU_AGY_BIN`、`MIWU_NODE_BIN` | 目录与二进制路径覆盖 |

## Docker

容器部署请参阅 [docker/README.md](https://github.com/musistudio/miwu/blob/main/docker/README.md) 与 [Docker 部署指南](https://miwudesk.top/guides/docker/)。

## 许可证

[MIT](LICENSE)
