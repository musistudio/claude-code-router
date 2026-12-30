---
title: CLI 安装与命令参考
pageTitle: CLI 安装与命令参考
eyebrow: 快速开始
lead: 面向终端与无桌面环境：通过 npm 安装 `@musistudio/miwu`，管理后台服务、快速接入供应商、验证配置方案与路由、使用 miwu Cloud 并按档案启动本机 Agent。
---

## CLI 与桌面版命令的区别

| 命令 | 来源 | 主要用途 |
| --- | --- | --- |
| `miwu` | npm 包 `@musistudio/miwu` | 不依赖 Electron，启动原生 RestAI 网关与浏览器管理 UI，并提供供应商、方案、路由、云端与 Agent 启动命令。 |
| `miwu-app` | miwu 桌面应用 | 桌面版自带的完整 CLI，可直接管理配置、控制运行中的桌面端并启动 Agent。 |

两者读写同一份本机配置目录（`config.sqlite` 与 `app-data/`），共享同一套 miwu Cloud 会话与同步历史。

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

## 让 Agent 安全执行多步任务

```sh
miwu doctor --json
miwu describe
miwu describe batch
miwu describe plugin test
miwu describe rpc getRequestLogs
```

检查 `doctor` 返回的 `owner`、`gateway.ready` 和 `issues`。离线环境可以开发和测试普通插件。用 `describe` 列出有结构化定义的命令，其他命令仍可查 `help <group> <action> --json`。

### 一次保存多项配置

把以下示例保存为 `plan.json`，替换地址并确认 `lab` 名称未被占用。每一步都是参数数组，后续步骤可以引用前面创建的资源。用 `describe batch` 查看允许的操作。步骤内只接受内联参数，整个计划可用 `-` 从标准输入读取。

```json
{
  "steps": [
    ["provider", "add", "--name", "lab", "--url", "https://example.org/v1", "--model", "one"],
    ["model", "add", "lab", "two"],
    ["rule", "add", "alias", "--data", { "pattern": "test", "target": "lab/two" }]
  ]
}
```

```sh
miwu batch @plan.json --dry-run --json
miwu batch @plan.json --plan "<planId>" --confirm --json
miwu model list lab
miwu rule get alias
```

默认只预览。核对每一步的 `fields` 和 `result`，确认后将 `<planId>` 替换为预览值。计划、配置版本或运行端类型变化时必须重新预览。预览生成的资源 ID 可能变化，以提交结果为准。任一步校验失败都不会保存计划。运行中的网关可能重新加载或重启。提交会替换最近一次 Recipe 撤销点，在下一次相关编辑前可执行返回的 `rollback` 参数数组。撤销只恢复保存的配置，无法撤销插件产生的外部操作。

### 等待、验证和排错

```sh
miwu wait gateway --ready --timeout 15000
miwu wait plugin hello --state loaded --timeout 15000
miwu logs list --status error --limit 10
miwu logs tail --limit 5 --timeout 30000 --json
miwu request --key-id "<id>" --model lab/two --prompt "hello" --trace --confirm
```

`logs tail` 默认从启动之后的新记录开始，每行一个 JSON 对象。使用 `--after <id>` 从指定记录之后继续。默认等一条记录，超时返回非零退出码和已读游标。`request` 会通过本机网关发送一次可能计费的请求，用 `key list` 获取密钥 ID。仅发送已获授权的数据。追踪会添加随机标识请求头，日志未采样或未匹配时会返回 `trace.matched=false`。

使用 `--json` 时，从标准错误最后一行读取 `code` 和 `error`。遇到 `REVISION_CONFLICT` 先重读配置并重新预览。遇到 `PROFILE_APPLY_INCOMPLETE` 检查 `details.clients`。写操作或真实请求超时后先验证状态，避免重复执行。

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

执行 `miwu help plugin --json`，其中 `plugin.templates` 提供四种模板的参数数组，可以按顺序传给 `executable`。执行 `debug` 和 `install` 前请审核源码、权限和安装预览。

```sh
miwu help plugin develop --json
miwu plugin init ./hello --template route
miwu plugin check ./hello
miwu plugin debug ./hello --path /plugins/hello/health --config '{"message":"test"}' --confirm
miwu plugin install ./hello --dry-run
miwu plugin install ./hello --confirm
miwu plugin status hello
```

用 `miwu plugin docs` 查阅离线教程，或阅读[扩展开发文档](/extensions/)。调试进程使用临时存储，执行的代码拥有当前用户的系统权限。本地安装直接引用源码目录。

### 管理市场插件版本

`plugin updates` 检查市场，`plugin upgrade` 升级版本，`plugin update --data` 继续用于修改配置。将下面的 `example-usage` 换成已安装的插件 ID。检查预览后，使用输出中的 `plan` 值确认同一次变更。市场内容或配置发生变化时需要重新预览。

```sh
miwu plugin updates
miwu plugin versions example-usage
miwu plugin upgrade example-usage --dry-run
miwu plugin upgrade example-usage --confirm --plan "<plan>"
miwu plugin install example-usage@1.2.0 --dry-run
miwu plugin pin example-usage --confirm
miwu plugin upgrade --all --dry-run
miwu plugin unpin example-usage --confirm
miwu plugin rollback example-usage --dry-run
```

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

## 安装、升级与卸载

npm 版 CLI 要求 **Node.js 22.16 及以上的 22.x 版本或 Node.js 24+**：

```sh
node --version
npm install -g @musistudio/miwu@latest
miwu --help
```

卸载（不会删除本地配置和数据库）：

```sh
npm uninstall -g @musistudio/miwu
```

如果安装后提示找不到 `miwu`，执行 `npm prefix -g` 确认全局 `bin` 目录已加入 `PATH`，并重新打开终端。

## 第一次启动

```sh
# 后台启动并打开浏览器管理界面
miwu ui

# SSH 或无桌面环境
miwu ui --no-open
```

管理界面默认监听 `http://127.0.0.1:3458`，模型网关默认监听 `http://127.0.0.1:3456`。管理 URL 携带的 `miwu_web_token` 仅用于保护管理 UI / RPC；模型网关访问鉴权需在 **高级 → API KEY** 单独创建 miwu 客户端 Key。

## 命令总览

| 命令分组 | 子命令 | 说明 |
| --- | --- | --- |
| 服务管理 | `start` / `ui` / `serve`（别名 `web`） / `stop` | 启动、打开、前台运行或停止管理服务与模型网关 |
| 供应商接入 | `add` / `import-curl` / `scan` | 快速添加供应商、从 cURL 导入、扫描本机服务或凭据 |
| 方案与路由 | `capabilities` / `schema` / `recipe` / `config` / `routing` | 校验、预览、应用、导出、回滚配置方案；静态模拟与解释路由 |
| miwu Cloud | `cloud <subcommand>` | 云端登录、云模型接入、端到端加密同步、设备管理与个人设备组网 |
| Agent 启动 | `miwu <配置名称或 ID> [cli\|app] [-- <参数>]` | 按已启用的 Agent 档案启动对应 CLI 或桌面应用 |

## 服务命令

### `miwu start` / `miwu ui` / `miwu serve`

```text
miwu start [--daemon] [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]
miwu ui    [--daemon] [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]
miwu serve [--daemon] [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]
miwu stop
```

| 选项 | 说明 |
| --- | --- |
| `--daemon` | 以后台守护模式运行（`start` 与 `ui` 默认后台；`serve` / `web` 传入 `--daemon` 后转为后台）。 |
| `--host <host>` | 管理服务监听地址，默认读取 `MIWU_WEB_HOST` 或 `127.0.0.1`（也支持 `--host=value`）。 |
| `--port <port>` | 管理服务首选端口，默认读取 `MIWU_WEB_PORT` 或 `3458`（`1..65535`，被占用时自动顺延）。 |
| `--open` / `--no-open` | 是否自动打开浏览器（`ui` 默认 `--open`，`start` 与 `serve` 默认 `--no-open`）。 |
| `--gateway` / `--no-gateway` | 是否同时启动模型网关（默认 `--gateway`）。 |

`start` 和 `ui` 会把 PID、管理 URL 与实例 Token 写入 `service.json`，重复执行时自动复用已运行的后台服务；修改监听参数前请先 `miwu stop`。`miwu serve`（别名 `miwu web`）留在前台并响应 `SIGINT` / `SIGTERM`，适合排错或交给 systemd / pm2 / launchd 托管（`miwu stop` 不会停止前台 `serve`）。

## 供应商命令

```sh
# 扫描本机推理服务（Ollama / LM Studio / vLLM / llama.cpp / MLX / SGLang）
miwu scan [--import]

# 扫描环境变量、Shell 配置、.env、Continue 与 Aider 凭据（默认仅输出掩码）
miwu scan --credentials [--import]

# 预览本机供应商，使用 --file 读取其他位置的配置
miwu scan --from cc-switch --json
miwu scan --from magpie --file ./providers.json --json

# 用预览返回的 ID 导入一项。省略 --id 会导入全部新供应商
miwu scan --from cc-switch --id <candidate-id> --import
miwu scan --from magpie --file ./providers.json --import

# 通过预设、URL、智能粘贴文本或标准输入添加供应商
miwu add [preset|url|input] [api-key] \
  [--url <url>] [--key <key>|--stdin] \
  [--name <name>] [--model <ids>] \
  [--protocol <protocol>] [--for <agent>]

# 从 cURL 命令导入供应商
miwu import-curl [curl-command] [--for <agent>] [--url <url>] [--key <key>|--stdin] [--name <name>] [--model <ids>] [--protocol <protocol>]
```

- `--protocol` 可选：`openai_chat_completions`、`openai_responses`、`anthropic_messages`、`gemini_generate_content`、`gemini_interactions`。
- `--for <agent>` 会把 `<provider>/<first-model>` 绑定到已有 Agent 档案，或为已知 Agent 自动新建已启用的档案。

## 配置方案、配置回滚与路由预演命令

以下命令均向标准输出打印格式化 JSON，`<file>` 与 `<body.json>` 支持传入 `-` 从标准输入读取：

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

- `miwu config diff` 等价于 `miwu recipe preview`，生成的 `token` 绑定当前 `configRevision` 与解析后的方案；配置变化后需重新预览。
- `miwu routing simulate` / `explain` 默认模拟 `POST /v1/messages`，不执行本地脚本、插件或上游推理。
- 详细流程与安全边界见 [配置方案](../../configuration/recipes/)。

## miwu Cloud 命令

```sh
# 服务地址管理（与桌面端共享 cloud/server.json；MIWU_CLOUD_URL 优先级更高）
miwu cloud server [origin|--default]

# 登录、双因素认证与登出
miwu cloud login [github|google] [--no-browser]
miwu cloud login --admin <email>
miwu cloud login --device
miwu cloud logout

# 账户状态、云模型、Stripe 充值与设备管理
miwu cloud status
miwu cloud models
miwu cloud topup <amount> <USD|CNY> [--no-browser]
miwu cloud order <id>
miwu cloud connect [model ...]
miwu cloud test <model> --confirm
miwu cloud revoke <key-id>
miwu cloud devices
miwu cloud remove-device <device-id>

# 端到端加密配置同步与本地备份恢复
miwu cloud keygen
miwu cloud push [--replace]
miwu cloud pull [--replace]
miwu cloud sync
miwu cloud restore
miwu cloud reset-sync --confirm

# 个人设备组网（共享本机直连 RestAI 模型，仅 /v1/chat/completions）
miwu cloud network [status]
miwu cloud network key --confirm
miwu cloud network identity
miwu cloud network proxy <share-id> <publisher-pin>
miwu cloud network trusted <share-id>
miwu cloud network allow <share-id> <public-key> --confirm
miwu cloud network deny <share-id> <public-key> --confirm
miwu cloud network revoke --confirm
miwu cloud network start <provider/model ...> [--market | --invite email[,email...]] [--concurrency N] [--max-requests N] [--per-user N] [--max-output-tokens N]
miwu cloud network market [cursor]
miwu cloud network add <share-id>
miwu cloud network accept
miwu cloud network usage
```

跨设备调用时，请从发布者处独立核实本次共享的完整 `mw2.…` 公钥串并作为 `<publisher-pin>` 传入。发布设备本机可省略该参数。完整说明、加密范围与组网限制见 [miwu Cloud](../../configuration/cloud/)。

## 按 Agent 配置启动

```text
miwu <配置名称或 ID> [cli|app] [-- <Agent 参数>]
```

示例：

```sh
miwu "Codex"
miwu "Codex" app
miwu "Claude Code" cli -- --model sonnet
miwu default-claude-code -- --help
```

规则与支持矩阵：

- `--cli` / `--app` 可替代位置参数 `cli` / `app`；Agent 自身参数建议放在 `--` 之后。
- **CLI + App**：`claude-code`、`codex`、`antigravity`、`opencode`（注：OpenCode App 需通过 miwu 桌面端打开）。
- **仅 CLI**：`grok`、`kimi`、`kilo`、`pi`。
- **仅 App**：`zcode`、`workbuddy`、`claude-design`（注：Claude Design 仅可在 miwu 桌面端打开）。
- **不支持追加额外 Agent 参数**：`zcode`、`claude-code`（App 模式）与 `antigravity`（App 模式）。
- **自动拉起临时受管网关**：`antigravity`、`grok`、`kimi` 与 `pi` 在 CLI 模式下若网关未运行，会自动启动临时后台服务并在最后一个受管会话退出后关闭。

## 配置与数据位置

| 平台 | 配置目录 |
| --- | --- |
| macOS / Linux | `~/.miwu` |
| Windows | `%APPDATA%\miwu` |

关键文件：`config.sqlite`（权威配置与客户端 API KEY）、`app-data/`（`usage.sqlite`、`request-logs.sqlite`、`context-archive.sqlite`、证书与日志正文侧车目录）、`service.json`、`profiles/`、`bin/`、`cloud/`。

## 环境变量参考

| 分类 | 环境变量 | 说明 |
| --- | --- | --- |
| 管理服务 | `MIWU_WEB_HOST`、`MIWU_WEB_PORT`、`MIWU_WEB_AUTH_TOKEN` | 管理服务默认监听地址、端口与固定认证 Token |
| 远程 Origin | `MIWU_PUBLIC_BASE_URL`、`MIWU_WEB_ALLOWED_ORIGINS` | 反向代理公开来源与额外允许的浏览器 Origin（逗号分隔） |
| 网关与目录 | `MIWU_RESTAI_BIN`、`MIWU_MODEL_CATALOG_PATH`、`MIWU_MODEL_CATALOG_URL`、`MIWU_RECIPE_CATALOG_URL`、`MIWU_PLUGIN_MARKETPLACE_URL`、`MIWU_RAW_TRACE_ENABLED` | 覆盖 `miwu-restai` 路径、模型/方案/插件目录地址与原始追踪开关 |
| 代理 | `HTTP_PROXY`、`HTTPS_PROXY`、`NO_PROXY` | 上游请求系统代理与绕过规则 |
| miwu Cloud | `MIWU_CLOUD_URL`、`MIWU_CLOUD_DEVICE_NAME`、`MIWU_CLOUD_ADMIN_PASSWORD`、`MIWU_CLOUD_LOGIN_CODE`、`MIWU_CLOUD_MFA_CODE`、`MIWU_CLOUD_SYNC_KEY` | 云端服务地址、设备名及非交互登录/同步凭据 |
| 路径覆盖 | `MIWU_INTERNAL_HOME_DIR`、`MIWU_INTERNAL_APP_DATA_DIR`、`MIWU_INTERNAL_USER_DATA_DIR`、`MIWU_AGY_BIN`、`MIWU_NODE_BIN` | 测试或自定义运行环境下的目录与二进制路径覆盖 |

远程监听（如 `--host 0.0.0.0`）时，务必固定强 `MIWU_WEB_AUTH_TOKEN`、设置 `MIWU_PUBLIC_BASE_URL` / `MIWU_WEB_ALLOWED_ORIGINS`，并在外层使用可信 HTTPS 反向代理与防火墙。

## 进程管理器示例

生产环境请运行 `miwu serve --no-open`，固定运行用户、`HOME`、监听地址与 `MIWU_WEB_AUTH_TOKEN`，不要同时再用 `miwu start` 拉起后台守护进程。

## 相关页面

- [安装并启动 miwu](../install/)
- [配置方案](../../configuration/recipes/)
- [miwu Cloud](../../configuration/cloud/)
- [Agent 配置](../../configuration/profiles/)
- [Docker 部署](../docker/)
