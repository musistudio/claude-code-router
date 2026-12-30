# miwu 4.0 的 RestAI 原生网关

网关程序 `miwu-restai` 直接链接 RestAI 的 Rust 原生库。支持独立运行和由现有应用托管两种方式。

## 独立网关

在 macOS 或 Linux 上准备 Git、Rust stable、C/C++ 编译工具和 tar。在仓库根目录运行以下命令。构建和运行都无需安装 Node.js。

```sh
./native/build-gateway.sh
./native/build-gateway.sh test
./native/target/release/miwu-restai --config /path/to/gateway.json
```

下面是独立配置的最小示例。替换两处密钥、供应商地址和模型名，并将配置文件权限设为仅当前用户可读。请使用专用网关配置，进程只读取指定的 JSON，在同一目录写入观测数据库，不会读取或写入任何 Agent 配置文件。

```json
{
  "gateway": { "host": "127.0.0.1", "port": 3456 },
  "APIKEY": "replace-with-a-local-secret",
  "Providers": [{
    "name": "C",
    "type": "openai_chat_completions",
    "baseUrl": "https://api.openai.com/v1",
    "api_key": "replace-with-a-provider-secret",
    "models": ["demo"]
  }]
}
```

客户端选择 `C/demo`，用 `Authorization: Bearer <网关密钥>` 访问公开端口。可用 `GET /ready` 检查就绪状态，用 `GET /v1/models` 确认已授权模型。独立模式下 `APIKEYS` 的每一项包含 `id`、`key`，可选 `name`、`expiresAt`、`limits`、`availableModels`。更改配置后重启网关。切勿把客户端指向内部回环端口。

独立模式提供静态和动态模型路由、按优先级尝试供应商凭据、`Router.fallback` 的重试和模型链、自定义请求头与请求体、HTTP 上游代理、JSON 和 SSE、Responses WebSocket 以及图片和视频 multipart 上传。代理的 `system` 模式读取 HTTP_PROXY、HTTPS_PROXY、NO_PROXY 和对应的小写环境变量。SQLite 保存每次尝试的用量和费用。

## 观测与请求日志

Rust 网关始终将已转发请求的用量写入 `usage.sqlite`。在网关 JSON 的顶层加入以下配置即可开启请求日志。

```json
{
  "observability": {
    "requestLogs": true,
    "agentAnalysis": false,
    "requestLogBodyCapture": "errors",
    "requestLogMaxBodyBytes": 1048576,
    "requestLogSuccessSampleRate": 1
  }
}
```

开启 `requestLogs` 或 `agentAnalysis` 后，网关将鉴权、选模失败及推理结果写入 `request-logs.sqlite`。独立模式的数据库与配置文件同目录，托管模式沿用桌面应用数据目录。两张表通过 `request_id` 关联，桌面端可直接查询。回退和 Fusion 可在一条请求日志中留下多个尝试记录。流式请求遇到错误事件或缺少协议终止标记时，日志标记为失败，并单独保留实际的 HTTP 状态码。

- `requestLogBodyCapture` 支持 `all`、`errors` 和 `none`，默认值为 `all`。网关过滤认证和 Cookie 等请求头。报文正文仍可能包含敏感信息，请限制数据目录的访问权限。
- `requestLogSuccessSampleRate` 取值为 0 至 1，只影响成功请求的详细日志。失败请求和用量统计不受采样影响。
- 每侧报文默认最多 50 MiB。超过 160 KiB 的正文存入 `request-log-bodies`，桌面端按需分块读取。启动及跨日写入时按本地日期清理过期请求日志和已无引用的正文，保留用量历史。
- 模型单价优先读取 `modelMetadata[模型名].pricing`，其次使用供应商 `billing`、全局费率或环境变量。未配置单价时，Rust 在后台下载 models.dev、LiteLLM 和 OpenRouter 的公开价格表。下载请求不携带模型名、提示词或供应商密钥。查不到单价的费用留空。

## 动态路由和插件

[路由](./src/public/routing.rs)按配置顺序执行 `Router.rules`，支持条件、模型前缀、请求体和请求头改写、模型链、规则脚本和 `CUSTOM_ROUTER_PATH`。脚本可以使用内联 `source` 或本地 `file`，文件在执行时读取。脚本超时、返回未配置模型或改写受保护请求头时，整条规则的改动都会丢弃。模型权限在解析出实际供应商后检查，也适用于备用模型。

[插件管理](./src/public/extensions.rs)、[协议适配](./src/public/extensions/adapters.rs)和 [RestAI 请求钩子](./src/plugins.rs)由 Rust 实现。声明式 `providerPlugins` 可以改写上游请求头、查询参数和编码后的 JSON。已有 `plugins[].coreGateway.plugins` 模块须具备 `core-gateway-plugins` 和 `trusted-code` 权限。只加载可信的本地脚本和插件，它们可以访问进程环境、文件和网络。

[脚本绑定](./src/public/script.rs)与 RestAI 的 `javascript` 功能共同链接同一份随上游提供的 QuickJS。只有执行脚本或加载模块时才创建虚拟机。路由脚本可用 `input` 和 `api`，包括 `env`、`hash`、`fetch` 和 `fs`。模块可用 CommonJS 或默认导出。兼容层提供有限的 `fs` 同步操作，不提供完整 Node.js API、npm 模块加载或原生扩展。

## Fusion 和 MCP

[虚拟模型](./src/public/fusion.rs)支持别名、前后缀、固定基座、指令注入和内部工具循环。对含内部工具的 Anthropic 请求，在发现 MCP 工具前检查 `safeguards`。工具回合按完整 JSON 或 SSE 事件解析，确认结束并收齐参数后才调用工具。Messages 和 Chat 的 `optimistic` 模式会立即转发可见文本，从第一个工具事件开始暂存，内部调用结束后继续输出并重排内容块序号。`buffered` 模式会等待完整回合。没有内部工具的普通流直接转发。

[MCP 客户端](./src/public/mcp.rs)支持 `stdio`（换行 JSON 和 Content-Length）、`streamable-http` 和 `sse`。可以直接在独立网关配置中设置 `gateway.mcpServers`，无需改动 Agent 设置。例如，以下配置片段把已有模型 `C/demo` 和一个 HTTP MCP 服务组合为 `Fusion/echo`。

```json
{
  "gateway": {
    "port": 3456,
    "mcpServers": [{"name": "echo", "transport": "streamable-http", "url": "http://127.0.0.1:9000/mcp"}]
  },
  "virtualModelProfiles": [{
    "key": "echo",
    "enabled": true,
    "baseModel": {"mode": "fixed", "fixedModel": "C/demo"},
    "execution": {"mode": "tool_loop", "maxTurns": 4, "maxToolCalls": 4},
    "tools": [{"name": "echo", "visibility": "internal"}],
    "materialization": {"enabled": true, "includeInGatewayModels": true}
  }]
}
```

外部 stdio 工具仍需提供其配置指定的可执行文件。选择原生工具或 HTTP 服务即可在未安装 Node.js 的机器上运行。

## 应用托管模式

现有应用通过标准输入给 Rust 传递私有启动消息。常规 IP 地址的公开网关端口由 Rust 监听。静态文本请求以及满足直接转发条件的路由规则、声明式供应商插件和 Fusion/MCP 请求由 Rust 处理，响应头包含 `x-miwu-engine: restai`。

托管应用中的扩展模块、本地 OAuth、浏览器工具、Profile 权限等仍保留应用宿主路径。Rust 监听公开端口时，转交宿主路由的推理请求也由 Rust 关联原始报文和用量。网关只给已筛选的密钥和供应商启用直接转发，避免同一请求重复执行规则和工具。启用入站代理、抓包或使用主机名监听时，原宿主仍持有公开端口。独立网关不管理 Agent 或 Profile 配置。

RestAI 自 `0caa942` 起将推理超时交给宿主管理。miwu 按 `API_TIMEOUT_MS` 等待响应，原生端向上取整到秒，至少 2 秒。尚未发送响应头时超时会返回 504，并按回退规则继续尝试。开始发送后，只有上游持续没有数据才会中断传输，RestAI 的心跳不会重置计时。

## 托管模式构建与验证

在仓库根目录安装 Node.js 22+、Git、Rust stable 和目标平台的原生编译工具。运行以下命令。

```sh
npm ci
npm run build:assets
npm run test:core
```

- [构建脚本](../build/restai.mjs) 默认从 `../../restai` 或 `.tmp/restai-<完整 SHA>` 的 Git 仓库导出 [RESTAI_REV](./RESTAI_REV) 锁定的提交，按 [Cargo.lock](./Cargo.lock) 使用 `--locked` 编译。两处都缺少该提交时，脚本从 GitHub 获取，构建机需要仓库读取权限。若提交尚未推送，可将包含该提交的 Git 仓库预置到上述缓存目录。
- npm、独立构建和 Docker 都在构建副本中应用[请求头观测补丁](./restai-upstream-headers.patch)，在发起 HTTP 请求或 WebSocket 握手前读取最终请求头。升级 RestAI 时需核对补丁与发送位置。网关在写入日志前使用[共享脱敏规则](./src/public/header-redaction.json)处理请求头。
- 用 npm 联调本地 RestAI 时，设置 `MIWU_RESTAI_DIR` 会将指定工作树中的依赖源码及未提交的修改复制到 `.tmp/restai-src-local`。联调使用 `.tmp/miwu-restai-local` 下的临时清单、锁文件和编译目录。独立构建和 Docker 构建始终使用锁定提交，`MIWU_RESTAI_DIR` 只指定包含该提交的 Git 仓库。
- `npm run build:restai` 只重建并安装原生程序。构建或运行时可以用 `MIWU_RESTAI_BIN` 指向同平台的 `miwu-restai`。该程序通过标准输入接收 miwu 专用启动消息，普通 RestAI CLI 无法直接代替。
- 启动后访问公共端口的 `GET /health`。正常时返回 `engine=restai`、`status=ok` 和本次启动的 `runtimeId`。供应商密钥及内部随机令牌通过标准输入传入。内部推理端点只接受内部令牌。父进程退出后子进程通过标准输入 EOF 退出。
- [观测回归测试](../packages/core/test/integration/gateway/restai-observability.test.mjs) 通过本机模拟上游验证原始报文、计价、流式状态、WebSocket 并发、旧库升级和桌面查询。
- [原生集成测试](../packages/core/test/integration/gateway/restai-native.test.mjs) 在回环地址模拟供应商和代理，可验证原生进程、协议转换、失败切换、流中断、代理认证及密钥隔离。

GitHub Actions 在构建前按 `native/RESTAI_REV` 检出 RestAI。若上游仓库需要认证，请在 miwu 的 Actions Secrets 中配置仅对 `musistudio/restai` 有内容读取权限的 `RESTAI_READ_TOKEN`。来自外部 fork 的拉取请求只执行版本、类型、界面和架构检查。

## CLI 跨平台打包

[CLI package 工作流](../.github/workflows/cli-package.yml) 可手动运行，也会在推送 `v*` 标签时运行。它使用同一份源码分别编译 macOS 和 Linux 的 x64、arm64 版本，以及 Windows x64 版本。Linux 使用 Ubuntu 22.04 的 glibc 环境。工作流生成一个 npm 压缩包，保存在 `cli-package` 构件中，不执行发布。标签构建使用 `https://usemiwu.dev` 作为 Cloud 登录地址。

本地复现时，在已安装依赖的工作区将各平台的 `npm run build:restai` 产物从 `packages/cli/dist/main` 复制到 `.tmp/cli-native/<平台>-<架构>/`。需准备 `darwin-arm64`、`darwin-x64`、`linux-arm64`、`linux-x64` 下的 `miwu-restai` 和 `win32-x64` 下的 `miwu-restai.exe`。在其中一个支持的平台执行 `npm run pack:cli`。[打包脚本](../build/pack-cli.mjs) 会校验每个文件的格式和架构，使用仓库内已有的模型目录构建 CLI，再将原生程序放入包内的 `dist/main/native/<平台>-<架构>/`。如有缺失或架构不符，打包会失败。开发和桌面端构建仍可只编译本机版本。

## 3.x 请求兼容性

[对照输入](../packages/core/test/integration/gateway/restai-comparison-cases.mjs) 保留两批共 359 组请求。[集成测试](../packages/core/test/integration/gateway/restai-comparison.test.mjs) 对实际 Rust 进程发送请求，检查上游收到的模型、参数和工具，以及客户端收到的 JSON、事件和错误。测试还会验证拒绝时没有发出供应商请求。托管入口和独立入口分别运行全部 359 组。独立进程的 PATH 不包含 Node.js，测试还会验证 MCP 发现、调用、鉴权和流式续接。测试使用本机模拟供应商，无法验证每个供应商实际开放的模型能力。

- miwu 仅对跨协议请求使用 RestAI 兼容转换。[Rust 入口](./src/compatibility.rs) 和 [托管桥接](../packages/core/src/gateway/core-runtime/restai.ts) 按本次尝试的目标协议处理字段。Messages、Chat、Responses 和 Gemini GenerateContent 优先使用供应商原生协议。跨协议转换会保留能映射的参数，跳过目标无法表达的普通扩展字段，只请求一个候选。需要多候选、供应商专用容器、上下文编辑或特定服务等级时请选择原生协议。
- Responses 转 Messages 时，如果客户端没有指定输出上限，使用 1,024。Messages 转 Responses 会保留系统提示和结构化输出格式。签名、加密思考和供应商执行记录不会当作可见文本发送给其他供应商。转换后的 Responses 继续提供 `output_text` 和 `finish_reason`。
- 没有延迟加载能力的目标会直接收到完整的函数定义。Messages 转 Responses 时，单个可选网页搜索工具的正整数 `max_uses` 会映射为 `max_tool_calls`，保留允许访问的域名。遇到无法等价转换的限制时，RestAI 会省略受限的可选工具或拒绝强制调用。Gemini 使用 `urlContext` 处理网页获取。Chat 或 Responses 收到的 `web_fetch` 和工具搜索函数由原客户端执行，网关不会主动访问模型返回的 URL。
- 同协议请求原样透传 Messages 的 `safeguards` 和 `container`、Gemini 的 `safetySettings` 和 `cachedContent`。跨协议时，目标协议不支持的字段会被忽略，请求继续转发。此时相应的审核设置或缓存内容不会生效。需要这些能力时请选择原生协议。Fusion 仍会在发现或执行内部工具前拒绝携带 `safeguards` 的请求。
- [Responses 历史插件](../packages/core/src/gateway/core-runtime/restai-history.ts) 按已认证的 API Key 隔离。在同一个运行时内可以使用 `previous_response_id`、`item_reference` 和 `conversation` 续接跨协议请求。未知的响应和条目引用返回 400。转换后的结果可查询、删除及读取 `input_items`。同步目标会在请求中完成 `background:true` 的任务。真正的异步队列、后台取消和远端历史由原生 Responses 供应商提供。
- `store:false` 不保留本轮历史。其余可用记录在内存中最多保留 15 分钟，共 512 条、32 MiB，单条最大 2 MiB。运行时重载、重启或记录淘汰后，跨协议请求需重新提交历史。原生 Responses 的资源请求仍走所属供应商。
- `GET /ready` 在运行时可用、配置了启用的供应商且插件没有报告不健康时返回 200，否则返回 503。就绪检查不会向供应商发送付费探测。兼容的 OpenAI 供应商可通过 `POST /v1/embeddings` 接收已配置的模型请求。

## 代理

使用 miwu 已有的 `proxy.upstream.mode` 配置。选择 `system` 时由 miwu 读取系统或环境代理，`custom` 使用自定义 HTTP 代理的主机、端口和可选账号密码，`none` 强制直连。配置在内核启动时传入，外部系统代理变更后需重启网关。回环目标和 `NO_PROXY` / `no_proxy` 中匹配的地址绕过代理。

RestAI 的 `GatewayConfig.upstream_proxy` 和 TOML 配置使用相同字段。以下例子适用于独立运行 RestAI。

```toml
[upstream_proxy]
http = "http://127.0.0.1:7890"
https = "http://127.0.0.1:7890"
no_proxy = "localhost,127.0.0.0/8,::1"
```

字段按目标 URL 的协议选择代理。HTTP 请求经转发代理发送，HTTPS 请求通过 CONNECT 建立隧道，TLS 校验保持开启。RestAI 默认忽略进程环境中的代理变量，未配置的协议直连。连接池按代理、排除名单和 TLS 配置区分。推理请求、资源上传与下载、Responses WebSocket 共用该策略。WS 按 HTTP 选择代理，WSS 按 HTTPS 选择代理并验证 TLS 证书。独立的 MCP、对象存储和遥测客户端仍使用各自的网络配置。

## 请求流程与扩展位置

[运行时编译器](../packages/core/src/gateway/core-runtime/restai.ts) 为供应商、凭据和协议生成内部路由。[原生宿主](./src/main.rs) 每 1,024 条路由创建一个 RestAI 路由表，共用监听端口。Messages、Chat Completions、Responses、Gemini GenerateContent 和 Interactions 使用原生适配器。转换方向取决于供应商能力和字段兼容性。客户端已收到数据的请求不会换凭据重放。

| 功能 | 实现位置 | 行为 |
| --- | --- | --- |
| 代理、协议和流式错误 | RestAI 上游 | 连接池按代理策略选择连接。Messages 处理 OpenRouter 重复推理文本，Responses 在流中断时发送协议对应的失败事件。 |
| 请求扩展、原始报文观测 | RestAI 上游 | `HttpPolicy::prepare_inference` 接收目标协议编码后的请求。`InferenceObserver` 观察实际发送的请求及响应分片。 |
| 供应商鉴权和请求参数 | [原生插件](./src/plugins.rs) 与 [miwu 插件桥接](../packages/core/src/gateway/core-runtime/restai-plugins.ts) | 需要动态处理时，原生插件凭一次性随机令牌回调回环地址上的 miwu。支持本地 OAuth、供应商规则、模型级 `extraBody` 与 `extraHeaders`、Responses 会话及工具严格性。插件不能重定向上游地址。 |
| 路由和凭据 | miwu 宿主 | 保留 API Key、Profile、JS 路由、模型链、重试、凭据优先级及冷却策略。 |
| Fusion、MCP 和 Tool Hub | [虚拟模型](../packages/core/src/gateway/core-runtime/restai-virtual.ts) 与 [共用 MCP 客户端](../packages/core/src/mcp/mcp-client.ts) | 按 Profile 注入指令与工具，解析请求内的媒体引用，内部调用通过 stdio、HTTP 或 SSE 执行，后续轮次仍经 RestAI。 |
| 图片、视频和资源操作 | [资源路由](../packages/core/src/gateway/core-runtime/restai-resources.ts) 与原生插件 | 图片生成与编辑、视频生成和轮询、Interactions 及 Responses 的查询、取消和删除使用受限的资源路径，复用代理策略。新建资源的凭据与调用者映射保存在进程内。 |
| 计费与日志 | [Rust 观测插件](./src/public/observe.rs)、[计价](./src/public/pricing.rs)和 [SQLite 写入器](./src/public/usage.rs) | 按用量、缓存读写和阶梯单价计算费用，共用有界队列写入用量及请求日志。 |

## WebSocket 和媒体上传

每个 RestAI 路由表的 HTTP 和 WebSocket 共享 512 MiB 的缓冲预算。单帧上限为 8 MiB，同协议 WebSocket 每个连接占用 48 MiB 预算。这给 8 个并发会话和 128 MiB HTTP 流量留出了空间。实际内存占用还取决于报文大小、日志策略和并发量。

- [Responses 会话](../packages/core/src/gateway/core-runtime/restai-websocket.ts) 使用 `WS /v1/responses`。客户端在握手时发送 `Authorization: Bearer <miwu API Key>`。若提供 `Origin`，其主机和端口须与请求一致。首个请求通过路由、Profile 和限流检查后才连接上游。会话固定到同一个 `openai_responses` 模型和凭据。供应商地址使用 HTTPS，只有回环地址允许 HTTP，地址不能带查询参数或片段。
- 发送 JSON 文本，例如 `{"type":"response.create","model":"供应商/模型","input":"你好"}`。续发可带 `previous_response_id`，也可发送 `response.cancel` 或 `response.append`。单条消息上限为 8 MiB。Chat 的 `messages`、Gemini 的 `contents` 和指定 `source_adapter=anthropic_messages` 的 Messages 请求交给 RestAI 适配器转换，返回 Responses 事件。上游握手由 `HttpPolicy::websocket_headers` 注入供应商凭据，客户端的 Cookie、代理认证和内部控制头不会转发。
- [媒体上传](../packages/core/src/gateway/core-runtime/restai-upload.ts) 支持 `POST /v1/images/edits`、`/v1/images/generations`、`/v1/videos`、`/v1/videos/generations`。使用 `multipart/form-data` 时必须提供唯一的文本字段 `model`。文件保留原始字节、文件名、类型和同名文件顺序，图片文件计入 API Key 图片配额，只有文本字段参与路由、插件处理和请求日志。每个请求最多 1,024 个字段，单个文本字段上限为 256 KiB。表单在内存中解析和重建，重试时会重新生成边界。

## 可信 JavaScript 插件

[插件生命周期](../packages/core/src/gateway/core-runtime/restai-lifecycle.ts) 接收 miwu 已授权的 `coreGateway.plugins`。模块可导出 `createGatewayPlugin({ config, plugin, logger })`、默认工厂或默认对象。模块以宿主权限执行。托管应用重新加载时检查入口、`watchFiles` 和 `manifest.files`。启动依次执行 `init` 和 `ready`，`GET /health` 的 `extensions` 返回插件健康状态。启动失败或停止时等待事件投递结束，按初始化的逆序执行 `drain`、`flush` 和 `close`。

- `requestHooks` 支持 `beforeAuth`、`beforeRouting`、`beforePrecheck` 和 `afterPrecheck`。`requestTransforms` 在 `beforeRouting` 或 `beforeUpstream` 修改请求。`routeResolvers` 可指定供应商和模型，需在授权前完成模型选择。HTTP 推理请求按首个解析器返回的 `targetProviders` 顺序执行故障切换，备用模型同样受 Profile 限制。匹配条件支持供应商名称、模型、源适配器和源路由。
- `providerHooks` 和 `providerPlugins` 可实现 `authenticate`、`transformRequest`、`transformResponse`。非流式 `responseHooks` 处理已转换的客户端载荷，`streamHooks` 可包装 SSE 响应。`httpRoutes` 支持精确路径、命名参数、末尾通配符、常用的请求和回复方法，默认校验网关密钥。桥接层不提供完整 Fastify 实例。插件可用 `providers` 添加仅在当前运行时生效的供应商。
- [旧 SDK 适配器](../packages/core/src/gateway/core-runtime/restai-adapters.ts) 支持 `sourceAdapters` 的路由、`toStandardRequest`、`isStreamingRequest` 和非流式 `fromStandardResponse`。标准请求进入正常的 Profile、路由和额度检查。目标适配器可实现 `buildRequestFromStandard` 和 `toStandardResponse`，请求须为供应商基址下的 JSON POST。内置转换仍由 Rust 执行。自定义流格式需使用 `streamHooks`。
- `eventHooks`、`agentEventHooks` 和 `billingEventHooks` 在事件进入 outbox 和 publisher 前执行。`execution` 可配置超时、并发、队列、熔断及失败处理。`delivery` 可配置重试、去重与死信。超时会触发 `AbortSignal`，未结束的调用继续占用并发名额。默认去重和死信记录只保存在进程内，持久化可使用 `deliveryStateStores`。

## 兼容范围与验证
- Messages 与 Chat 支持边输出文本边等待内部工具。其他协议的工具循环先缓冲当前轮次。同一轮混合调用客户端和内部工具时，内部工具执行结果以文本返回，客户端继续处理自己的调用。未完整结束的流不会触发内部工具。
- 推理请求、非流式响应、单个流事件的大小上限分别为 64、32 和 8 MiB。媒体资源请求支持 JSON 和 multipart，原生层上限 256 MiB。
- 原始报文按配置截断，每个方向最多 50 MiB，繁忙时会跳过采集。资源归属记录只在当前网关进程中保留，重启后多供应商环境可能需要重新指定目标。计费支持输入、输出、缓存读取和写入的基础费率及分档计价。每档按累计 token 上限计算，超出最后一档的部分使用基础费率。
- [观测回归测试](../packages/core/test/integration/gateway/restai-observability.test.mjs) 通过本机模拟上游验证原始报文、计价、流式状态、WebSocket 并发、旧库升级和桌面查询。
- [原生集成测试](../packages/core/test/integration/gateway/restai-native.test.mjs)、[插件集成测试](../packages/core/test/integration/gateway/restai-plugins.test.mjs) 和 [传输及生命周期测试](../packages/core/test/integration/gateway/restai-transport.test.mjs) 使用本机模拟供应商、代理和 MCP 进程。运行 `npm run test:system` 可额外验证 Docker 启动、重启、Nginx WebSocket 升级和大于 8 MiB 的上传。真实付费媒体调用需要独立的凭据和显式测试开关。
