# miwu 原生账号切换设计

适用于本机直连登录、Codex 与 Pi 号池，以及绑定账号组的网关配置。

## 先明确用户想保留什么

**想继续用原来的配置和历史**，选择「在当前目录更换登录」。由官方客户端重新认证，登录目录保持不变。当前版本没有公开、通用的接口，可以把 miwu 保存的任意另一份订阅登录直接设为原目录的活动账号。

**想在已登录的 A、B 之间一键切换**，选择「设为直连默认账号」。每次启动官方 CLI 前选定登录目录，复用上次的授权。账号之间的设置、历史和插件也可能不同。切回 A 时仍能看到 A 的历史。

两个操作都独立于供应商、模型选择和调度策略。miwu 网关可以完全关闭。模型请求由官方 CLI 发往其原生服务，miwu 不代理推理、不注入工具、不接管终端、不按 429 换号。选择只影响之后启动的本机 CLI。首版不承诺影响 IDE、桌面应用、远端 App Server 或已运行的任务。

## 账号分组与运行中的切换

绑定代理池后，`miwu account run codex --pool` 使用[临时模型供应商](../../packages/core/src/accounts/codex-pool.ts)和[回环代理](../../packages/core/src/accounts/session-proxy.ts)。用 `--group` 显式选组或在当前目录执行 `miwu account bind codex 组名`。客户端使用临时密钥访问本机 Responses 接口。每次请求都配对同一身份的凭据和节点。任务内自动换号只更新[本次启动内对应线程的绑定](../../packages/core/src/accounts/pool-session.ts)，不写系统登录。只有未指定组的启动才跟随手动切换的系统登录，自动候选限定为同一目录的未分组账号。

[分组与项目绑定](../../packages/core/src/accounts/groups.ts)保存在本机 SQLite。网关通过经鉴权的配置 ID 选择组，按组约束所有候选及回退。项目绑定按 Agent 与真实工作目录区分。授权成员按稳定身份去重。已有登录优先使用托管凭据，刷新时校验成员与工作区。自动切换只向授权成员发送上下文和工具结果。代理独占只约束节点分配，不能防止代理服务轮换出口。

桌面端按客户端把切号策略和阈值保存在本机 `switch_policy`，与网关调度配置分开。旧的 `auto_switch` 行继续表示启用状态。默认按剩余额度排序，另可选择顺序轮换、最早重置优先。后者在首次选择任务登录时也生效，优先比较实际周周期的重置时间。Codex 系统登录需要另行授权才会自动切换，桌面端会等待号池 CLI 退出并复核凭据和额度。

开启自动切号后，HTTP 429 和[响应流中的额度错误](../../packages/core/src/accounts/codex-pool-stream.ts)都会触发额度复核。确认达到阈值并切换成功后，若只有开场事件，原生号池在同一请求中最多尝试三个不同身份。已经向 CLI 发送内容时，只有支持重连且具备线程标识的客户端才可结束旧流并尝试续跑。Codex CLI 0.178.0 和 Pi 1.10.0 在本机测试中会自动重连，携带已完成的工具调用和结果。miwu 在重连请求中检查这些调用的结果，缺失或超时返回 409。重连请求不会再次自动切号。未完成的文本可能重新生成，其他版本的重连行为可能不同。

### 首段输出和流中切换

[网关流处理](../../packages/core/src/accounts/pool-stream.ts)在收到完整 SSE 事件时立即转发。仅启用调度、已绑定多账号组、未固定账号、仍有尝试次数且存在备用账号时，才尝试以下恢复。

- Chat Completions 和 Gemini 的单条纯文本流可以在同一连接内续写一次。收到明确的账号额度错误时，先结束原账号的请求，再按原始分组、当前成员、代理、限额和请求预算选择另一个账号。新请求保留原对话及工具结果，并在末尾附加已显示的助手文字和一条标明自动恢复的续写请求。客户端不会收到额外用户输入。第二个账号返回的文字可能重复或偏离原回答。
- 客户端目录中通过网关启动的 CLI 还可使用 [Messages 和 Responses 的单文本块续写](../../packages/core/src/accounts/pool-text-block.ts)。Responses 要求显式关闭存储、提交完整输入数组且不引用服务端状态。网关保留原回复和内容项的 ID，跳过重复的开场事件，合并终态快照。备用流未完成或出现意外的工具事件时返回原错误。
- 网关只保留已下发文字的有限副本，单个事件和文字副本分别限制在 262144 个 UTF-16 码元内。遇到工具参数、已结束的回复、签名思考、服务端操作、结构化输出或未知事件时停止拼接。上传、WebSocket、固定凭据和服务端会话引用不使用这条续写路径。没有可用账号时保留错误。
- Claude Code 通过 Messages 网关使用 API Key 时，客户端可在流内额度错误后自行发起非流式重试。调度器会排除暂时不可用的凭据。Claude Code 文件登录仍由原生进程管理，自动切号等待 CLI 退出。独立账号会话始终固定身份。
- Grok 默认使用 Responses，协议转换可能将额度错误改写成普通断流错误。miwu 为这个会话、账号组、模型和完整输入的摘要暂存失败凭据，最多 120 秒，只在客户端重试相同请求时避开该凭据。一般断流不会把账号标记为全局额度耗尽。已下发工具或不确定的事件不触发这项处理。

## 本机验证

使用临时 HOME、模拟凭据、本地模型服务和真实 CLI。先调用一次只读工具，再等待客户端发出文字事件，约 9.5 秒后在同一回复中注入额度错误。检查请求从 A 切到 B、B 收到已有工具结果、原进程完成任务。延迟只在模拟服务中设置。未使用真实订阅额度。普通打印模式可能合并文字，因此部分客户端通过 ACP 或增量事件验证输出时序。

| 客户端 | 验证入口 | 已输出后发生额度错误的结果 |
| --- | --- | --- |
| Codex 0.178.0 | 原生号池，app-server | 读取时间，自动重连，携带工具结果完成 |
| Pi 1.10.0 | Codex 账号组，JSON 事件 | 读文件，原进程重连并完成 |
| Claude Code 2.1.357 | Messages，stream-json | 读文件，自动发起非流式重试并完成 |
| OpenCode 1.19.6、Kilo 7.11.3、Kimi Code 2.9.1 | Chat Completions，ACP | 读文件，组内备用账号收到已显示的前缀并续写 |
| Qwen Code 0.34.0 | Chat Completions，stream-json 增量事件 | 读文件，同一连接续写 |
| GitHub Copilot CLI 1.0.114 | Chat Completions，JSON 增量事件 | 通过 view 读取测试文件，同一连接续写 |
| Cline 3.0.77 | Chat Completions，JSON 事件 | 通过 read_files 读文件，组内续写后调用 submit_and_exit，收到 completed 终态 |
| Crush 1.2.1 | Chat Completions，run | 通过 view 读文件，同一连接续写。使用 openai-compat 避免转换为 Responses 时丢失额度错误码 |
| Gemini CLI 0.74.1 | streamGenerateContent，stream-json | 读文件，同一连接续写 |
| Goose 1.64.0 | Chat Completions，run | 通过 shell 读取测试文件，同一连接续写 |
| Grok 2.0.31 | Responses 转 Chat Completions，streaming-json | 读文件，原生重试切到 B 并完成。显式 Chat Completions 模式也通过续写验证 |

回归用例见[号池与流式读取测试](../../packages/core/test/unit/plugins/account-proxy.test.mjs)和[网关分组与协议测试](../../packages/core/test/integration/gateway/account-proxy.test.mjs)。网关测试还会遍历客户端目录里所有可直接启动的 CLI，按各自协议发送请求。上表列出实际运行过的客户端，其他客户端仅验证了网关行为。不同版本或网络条件下可能出现重连提示、部分文字重新生成或中断。跨账号操作不能保证严格的恰好一次执行。

### 直连登录验证

| 客户端 | 观察 | 对产品的影响 |
| --- | --- | --- |
| Claude Code 2.1.357 | `claude auth` 公开 `login`、`logout`、`status`。`--allow-account-switch` 只适用于 `--print` 恢复已有会话 | 原目录可运行 `claude auth login --claudeai` 或交互式 `/login`。邮箱参数只预填登录页。不能用恢复参数选择账号。[官方认证说明](https://code.claude.com/docs/en/authentication)和[命令行参考](https://code.claude.com/docs/en/cli-reference) |
| Claude Code 目录实验 | 仅在默认 `settings.json` 的 `env` 设置 `CLAUDE_CONFIG_DIR`，`auth status --json` 返回了目标目录，却显示原目录的模拟邮箱。在进程启动前设置变量，模拟身份和 `projectsDirectory` 都随之切换 | 以启动环境选择目录，校验身份与目录。macOS 钥匙串条目也按目录区分。不要仅根据 `loggedIn` 或 `apiProvider` 判定直连。[目录与凭据](https://code.claude.com/docs/en/authentication#log-in-with-multiple-accounts) |
| Codex CLI 0.178.0 | `codex login` 有 `status`，没有 `switch`。`--profile` 叠加配置。对临时 A、B、A 分别设置 `CODEX_HOME`，文件存储下 `login status` 返回码为 0、1、0 | 按目录复用登录。文件模式的 `auth.json`、本地配置与会话状态受目录影响。[认证存储](https://learn.chatgpt.com/docs/auth)和[本地状态](https://learn.chatgpt.com/docs/config-file/config-advanced) |
| Codex 0.178.0 和本机附带的 0.180.0-alpha.5.1 | 通过标准输入输出运行临时 `app-server`。未声明 `experimentalApi` 时 `accountSession/list` 返回 -32600，声明后未登录目录返回空列表，`supportsChatgptAccountSwitching=false` | 空目录结果只证明本次探测状态。0.178.0 的[发行版协议](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/app-server/README.md#saved-accounts-and-workspace-switching-experimental)另行确认仅可切换当前登录下的工作区。不能由此推断未来版本或所有登录状态 |

### 两个容易误判的场景

- **已有转发配置**。Claude 用户设置可能包含 `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN` 和模型覆盖，地址可能指向本机回环。地址本身不能证明服务属于 miwu。单换 OAuth 可能仍走原地址。Codex 可能只在命名档案中指定 `model_provider`。检查时要区分顶层、档案、项目配置和命令行覆盖。
- **Codex 工作区与用户账号**。`accountSession/add` 可以发起另一个用户的授权，但 0.178.0 不会因此激活该用户。`accountSession/switch` 的 `sessionId` 指登录，`accountId` 指工作区。切工作区可能停止已加载的线程。官方 `codex login` 的 ChatGPT 登录路径会先尝试清除并撤销已有授权，取消浏览器操作不保证保留原登录。参见[该版本登录实现](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/cli/src/login.rs#L118-L161)。不能在原目录静默试登，也不要用 `logout` 作为准备动作。

## 产品入口和操作

在「供应商」中打开「直连账号」，通过官方客户端添加 Claude Code 或 Codex 登录。可以只用一次，或为两个客户端分别设定默认账号。桌面版还可以右键托盘切换默认账号。桌面「本次使用」打开系统终端，网页版提供可复制的启动命令。需要留在当前项目目录时，直接在该目录运行命令。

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

## 工程设计

1. **账号目录**。抽出[本机账号存储与 CLI 解析](../../packages/core/src/accounts/account-home.ts)和[独立登录流程](../../packages/core/src/accounts/manager.ts)供直连与调度共用。只接受本机已登记的账号 ID，校验客户端类型、真实目录、所有权和登录状态。新建账号先在空目录完成授权，不覆盖现有已登录目录。新增直连账号不自动调用 `applyScheduler`，不创建供应商，不加入调度池。
2. **本机选择**。[本机数据库](../../packages/core/src/accounts/state.ts) `native-accounts.sqlite` 保存客户端对应的账号 ID，`PRAGMA user_version` 记录选择版本。缺省代表跟随系统。保存前在 SQLite 写事务内复核版本及账号。禁止同步、导出或记录凭据。删除或退出被选中的账号前提示先解除绑定。若目录丢失、身份变化或需要重新认证，阻止启动并提示修复，避免把任务发给其他账号。
3. **直连启动**。在 [CLI 分派](../../packages/cli/src/cli.ts) 的目录刷新与网关启动之前处理命令。复用[原生前台启动](../../packages/cli/src/profile-command.ts)的终端处理，按调用时的项目目录执行。使用独立的启动计划，绕开[网关档案写入](../../packages/core/src/profiles/service.ts)。不复用旧的 [Claude 直连自动选择](../../packages/core/src/plugins/built-ins/account-scheduler/claude-account.ts)，它依赖已启用的调度器，且会写状态栏与限流钩子。
4. **连接检查**。对最终进程环境、所选目录、受信任的项目配置和启动参数检查路由。识别 Claude 的认证覆盖、`apiKeyHelper`、云供应商、额外 `--settings`，以及 Codex 的 `model_provider`、自定义 URL、`--profile`、`-c`、`--remote` 和管理策略。隔离目录不继承系统用户目录中的路由设置。对继承的环境变量及命令行覆盖采取保守检查。未知来源、显式冲突或政策要求使用网关时提示并停止直连。不要卸载组织策略、删除用户配置或擅自清除企业网络代理。
5. **Claude 启动**。在创建进程前传入选中账号的绝对 `CLAUDE_CONFIG_DIR`。用相同环境运行 `claude auth status --json`，校验目录、`authMethod` 和已登记身份。保留原生模型、工具授权和刷新机制，无需从钥匙串导出令牌。
6. **Codex 启动**。传入选中的 `CODEX_HOME`。miwu 已登记的文件模式登录沿用 `cli_auth_credentials_store="file"`，遵守管理员要求。用官方 `login status` 检查本机登录状态，对照隔离目录中的工作区和成员标识复核身份。系统工作区操作通过短时标准输入输出 `accountSession/list` 和 `accountSession/switch` 完成，仅允许当前登录，不发起浏览器补充授权。若返回的身份信息不足以核实目标，要求用户复核或重新登录。不得拼接 `other_sessions`、替换系统 `auth.json` 或共用可写凭据副本。
7. **并发与恢复**。选择只在启动时读取一次。带活动任务的账号不得由 miwu 静默重登、注销或删除。对同时用于网关的账号明确显示共享关系，存在并发刷新或写入冲突时先暂停该账号的后台操作。跨账号恢复对话需要用户在原生客户端明确选择，禁止自动复制会话、软链接存储、模拟按键或重放任务。

## 验收与复现

运行 [本机能力探测脚本](../../scripts/probe-native-accounts.mjs) 可以复查上表中的目录选择和实验接口。脚本使用临时 HOME、虚构身份、无效测试凭据及空白 Codex 登录目录，结束后清理。该测试只证明本地身份选择与协议响应，尚未使用真实订阅进行跨账号请求。

```sh
node scripts/probe-native-accounts.mjs
```

离线回归包括 [CLI 与交互式 Shell](../../packages/cli/test/integration/native-accounts.test.mjs)、[登录占用与连接检查](../../packages/core/test/unit/plugins/direct-accounts.test.mjs)和[托盘操作](../../packages/electron/test/unit/direct-account-menu.test.ts)。本机已用临时身份分别执行 Claude Code 与 Codex 的 A → B → A 选择和状态命令。真实账号推理、组织政策与未来版本仍需在获授权环境复核。

- miwu 网关关闭时，原生界面在项目目录中可用。用获授权的测试账号确认推理成功，miwu 无推理请求记录。未绑定代理时不产生新监听端口。使用代理时仅监听带临时凭据的回环端口，Codex 另有一个临时模型接口，会话退出时一并关闭。
- 两种客户端分别进行 A → B → A，原窗口仍在原账号。各自历史和设置保留，切换一个客户端不影响另一个。系统默认设置、供应商、调度复选框及网关档案均未变化。
- 目标登录失效、命令行覆盖、受管策略、重复安装 shell 集成和并发切换均有可理解的结果。丢失登录不能自动切到其他身份。
- 实验性工作区操作仅显示当前登录的工作区。对新增的跨用户原生切换能力，需要重新核实官方版本、服务端能力及切换后的身份。
