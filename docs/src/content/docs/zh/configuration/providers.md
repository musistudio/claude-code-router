---
title: 供应商配置
pageTitle: 供应商配置
eyebrow: 详细配置
lead: 接入并管理 CCR 的上游模型服务：导入本机 Agent 登录态，配置协议、API 地址、模型列表和凭据池，以及账号用量读取。需要添加或调整供应商时使用本页。
---

## 导入本机 Agent 登录态

添加供应商时，CCR 会扫描本机已有的 Agent 登录状态。检测到可复用凭据后，添加弹窗会显示对应导入入口。导入会创建一个普通供应商和配套 provider plugin，让 CCR 复用本机 Agent 授权访问上游服务，不需要再手动粘贴常规 API Key。

### Claude Code

Claude Code 导入会读取本机 Claude Code OAuth 凭据。检测到可用 access token 时，可以导入为 `Claude Code API` 供应商。

导入后：

1. 协议使用 `anthropic_messages`。
2. 默认模型包含 `claude-sonnet-5`，后续可以在供应商模型列表中增减模型。
3. CCR 会创建 OAuth provider plugin，把请求认证转换为 Claude Code 登录态。
4. 账号用量会使用 Anthropic OAuth 用量接口，适合在供应商列表、托盘或账号面板里查看额度状态。

如果只检测到登录痕迹但没有可用 access token，导入入口会显示不可导入原因。此时先在 Claude Code 中重新登录，再回到 CCR 添加供应商。

### Codex

Codex 导入会读取本机 Codex 登录文件和模型缓存。检测到 Codex access token 或 refresh token 时，可以导入为 `Codex API` 供应商。

导入后：

1. 协议使用 `openai_responses`。
2. API 地址指向 Codex 后端，默认模型至少包含 `gpt-5-codex`，也会合并本机模型缓存中的模型和显示名。
3. CCR 会创建 Codex OAuth provider plugin，并在需要时刷新访问凭据。
4. 账号用量会读取 Codex 额度、余额和 token 统计接口。

导入后可以直接在路由或 Agent 配置中选择 `Codex API/模型名`。如果模型缓存较旧，可以先打开 Codex 让它刷新模型列表，再回到 CCR 重新导入或编辑模型。

### ZCode

ZCode 导入会读取本机 ZCode 配置中的供应商 API Key、API 地址和模型列表。只有检测到可用供应商 Key 和 Base URL 时，才能导入为 `ZCode API` 供应商。

导入后：

1. 协议使用 `anthropic_messages`。
2. 模型优先来自 ZCode 本机配置；没有配置时会使用 ZCode 运行缓存或默认模型。
3. CCR 会创建 API Key provider plugin，把 ZCode 本机配置中的 Key 用于请求认证。
4. 如果 API 地址命中 CCR 内置预设，账号用量配置会复用对应预设。

如果只检测到 ZCode 登录态，但没有检测到可用供应商 API Key，导入入口会显示不可导入。此时需要先在 ZCode 中配置可用模型供应商，再回到 CCR 添加供应商。

### Kimi CLI

Kimi CLI 导入会读取本机 Kimi 配置（默认 `~/.kimi-code/config.toml`）中的受管 OAuth 登录态或 API Key。检测到可用凭据时，可以导入为 `Kimi CLI API` 供应商。

导入后：

1. 协议使用 `openai_chat_completions`。
2. 模型优先来自 Kimi 配置中的模型列表，没有时回退到默认模型 `kimi-for-coding`。
3. CCR 会按凭据类型创建 OAuth 或 API Key provider plugin，复用 Kimi 登录态访问上游服务。

如果只检测到登录痕迹但没有可用的 OAuth token，导入入口会显示原因。此时先在 Kimi CLI 中运行 `/login`，再回到 CCR 重新扫描。

### OpenCode

OpenCode 导入会同时读取本机认证文件、OpenCode 配置和模型目录缓存。CCR 会把目录中的 `opencode` 与 `opencode-go` 供应商 ID 视为不同服务，因此即使两边存在同名模型，也不会把 Go 套餐误导入为 Zen。

每个供应商 ID 的凭据解析顺序为：OpenCode 配置（`provider.opencode` 或 `provider.opencode-go` 的 `options.apiKey`，支持 `{env:VAR}` 与 `{file:path}` 引用）、`OPENCODE_AUTH_CONTENT`、OpenCode 的 `auth.json`，最后是环境变量。`OPENCODE_API_KEY` 与 OpenCode 的目录行为一致，同时适用于 Zen 和 Go；CCR 也接受 `OPENCODE_GO_API_KEY` 作为 Go 专用覆盖值。

导入后：

1. Zen 保留配置或缓存中的 API 地址，缺省为 `https://opencode.ai/zen/v1`；零费用的 Zen 公共模型仍可在未登录时导入。
2. OpenCode Go 使用自己的目录条目和 API 地址，缺省为 `https://opencode.ai/zen/go/v1`，并使用按上述顺序解析出的 `opencode-go` 凭据。
3. 模型 ID 和显示名来自对应的 OpenCode 供应商目录。CCR 按每个模型声明的 AI SDK 包分别归入 OpenAI Responses、Chat Completions、Anthropic 或 Gemini 协议，支持同一目录中混合多种协议。
4. 请求发往 OpenCode Go 官方地址时，CCR 会把 `x-claude-code-session-id`（或旧版 `x-claude-session-id`）转发为 `x-opencode-session`。客户端两者都未提供时，CCR 会优先使用请求中的 `metadata.user_id`，否则使用进程内生成一次的稳定 `ccr-<uuid>`，这是为不发送会话标识的客户端提供的最后兜底；显式配置的 `x-opencode-session` 优先。Zen 和其他无关供应商不会被添加此请求头。
5. CCR 会保留编程 Agent 的 `User-Agent`，并在 Go Chat 响应中同时识别 OpenAI 兼容的 `prompt_tokens_details.cached_tokens` 与 DeepSeek 原生的 `prompt_cache_hit_tokens`。如果上游没有返回这两个字段，缓存读取量就是不可用状态，CCR 不会根据提示词长度进行猜测。
6. OpenCode Go 的账户用量会使用导入的 `opencode-go` 密钥请求 `GET https://opencode.ai/zen/go/v1/usage`，把 5 小时、每周和每月窗口显示为剩余百分比。Zen 没有对应的账户用量端点，因此只会自动读取 Go。

如果 OpenCode Go 不可用，或添加供应商时没有出现 Go 导入项，请先在 OpenCode 中连接 `OpenCode Go` 并让 OpenCode 刷新本机模型缓存，然后回到 CCR 重新扫描。

## 主字段

| 字段 | 代表的能力 |
| --- | --- |
| 选择 预设供应商 | 套用 CCR 内置供应商模板，包括默认 API 地址、可用协议、默认模型、图标、官网链接和部分供应商的用量读取配置。选择 `其他 / 自定义 API 地址` 时，可以接入任意兼容 OpenAI、Anthropic 或 Gemini 协议的上游服务。 |
| 名称 | CCR 内部显示名，也是路由、模型选择、日志和配置中识别供应商的名字。名称必须唯一，建议短且稳定。 |
| API 地址 | 上游 API Base URL。它决定请求实际发往哪里，也用于协议探测、模型列表探测、图标探测和安全校验。预设供应商添加时默认隐藏该字段，可在高级设置里覆盖。自定义供应商必须填写。 |
| API 密钥 | 默认供应商凭据。没有配置凭据池时，模型请求会使用这条 Key；协议探测、模型探测、连通性检测和默认用量读取也会使用它。只填写由当前 API 地址对应供应商签发的 Key。 |
| 模型 | 暴露给 CCR 的模型 ID 列表。路由规则、Agent 配置的模型选择、模型目录和客户端 `/models` 响应都会基于这里的模型。 |
| 搜索模型 / 全部 / 清除 | 当 CCR 能从上游或模型目录拿到模型列表时，可以搜索、全选、清除并勾选模型。勾选结果会保存到供应商的模型列表。 |
| 自定义模型 | 手动添加没有被探测出来的模型 ID。适合供应商没有 `/models` 接口，或新模型还未进入模型目录的情况。 |
| 检测协议 | 选择或手动添加模型后，逐个验证模型支持的协议并保存可用地址。 |
| 检测连通性 | 手动选择协议后，可用真实请求检查所选模型。 |
| 要检测的模型 | 连接检查确认弹窗中的模型选择。用于控制只测试部分模型，避免一次性检查全部模型造成额外消耗。 |
| 检测结果 | 展示每个模型是否可用、命中的协议和上游返回的诊断信息。可用结果不会自动增加模型，仍以弹窗主表单中的模型选择为准。 |

## 按模型检测协议

填写地址和凭据时，CCR 只获取模型列表。选好模型并点击 **检测协议** 后，CCR 会按候选协议发送真实的短推理请求。只有返回对应协议的有效推理响应，才会记录为支持。每个模型至少需要一个验证通过的协议，保存后 CCR 按模型选择协议与上游地址。

请求会限制输出长度，每个模型可能触发多次请求，产生费用或占用配额。自动检测只测试对话协议，不生成图片或视频。若检测失败，可展开模型查看详情，重试或移除该模型。也可以关闭自动探测，手动指定协议并用 **检测连通性** 检查部分模型。

编辑供应商时，点击 **检测新增模型** 只会请求新添加的模型。已有模型会沿用保存的协议。若部分模型检测失败，点击 **重试未通过的模型** 可以只重试失败项。点击 **重新检测** 会重新请求当前选中的全部模型。更换 API 地址、凭据或附加请求参数后，需要重新验证。

对已按模型保存协议的供应商，**自动拉取最新模型** 每 10 分钟更新一次模型列表。后台不会发送推理请求。需要启用新模型时，在编辑页勾选它并检测协议。

## 凭据

`API 密钥` 是最简单的单 Key 配置。需要管理多条上游 Key 时，展开“高级设置”中的“凭据池”。

| 字段 | 代表的能力 |
| --- | --- |
| 显示凭据配置 | 展开或收起凭据池配置。未展开不影响已保存的凭据，只是隐藏编辑区域。 |
| 导入 JSON | 从 JSON 文件批量导入凭据。支持顶层数组，或对象中的 `credentials`、`keys`、`apiKeys` 数组。 |
| 添加 Key | 新增一条上游 API Key。 |
| 启用 | 控制单条凭据是否参与请求转发和用量读取。关闭后保留配置，但不会被选中。 |
| 名称 | 单条凭据的显示名。会出现在账号用量、日志和内部诊断里，建议写成可识别的用途或额度来源。 |
| API 密钥 | 该凭据实际发送给上游的 Key。配置了凭据池后，CCR 会把启用的凭据展开成多个内部上游目标，并优先使用凭据池中的 Key。主表单的默认 `API 密钥` 只作为单 Key 配置使用。 |
| 移除 | 删除当前凭据行。 |
| Key 高级选项 | 展开单条凭据的调度和限额字段。 |
| 优先级 | 凭据优先级，数字越小越优先。未填写时按凭据行顺序作为优先级。 |
| 权重 | 同优先级、相近使用率下的排序权重，数字越大越优先。未填写时为 `1`。 |
| 限制 JSON | 该 Key 的本地限额规则。CCR 会按请求、tokens 或图片数量统计窗口使用量，达到上限后自动跳过该 Key，尝试同供应商的其他可用 Key。 |

`限制 JSON` 支持的常用字段：

| 字段 | 含义 |
| --- | --- |
| `rpm` / `rph` / `rpd` | 每分钟 / 每小时 / 每天最多请求数 |
| `tpm` / `tph` / `tpd` | 每分钟 / 每小时 / 每天最多 tokens |
| `ipm` / `iph` / `ipd` | 每分钟 / 每小时 / 每天最多图片数 |
| `maxRequests` + `windowMs` | 自定义时间窗口内最多请求数 |
| `maxTokens` + `quotaWindowMs` | 自定义时间窗口内最多 tokens |

示例：

```json
{
  "rpm": 60,
  "tpm": 100000
}
```

凭据池的作用是“上游 Key 池”，不同于“API 密钥”页面里的 CCR 客户端访问 Key。前者控制 CCR 调用供应商时使用哪个 Key，后者控制客户端访问 CCR 时使用哪个 Key。

## 用量读取

“获取用量”用于让 CCR 在供应商列表、托盘或账号面板中展示余额、套餐额度、状态和错误信息。它不会影响模型是否能请求，只影响账号用量展示。

| 字段 | 代表的能力 |
| --- | --- |
| 获取用量 | 启用或关闭该供应商的账号用量读取。关闭后不请求用量接口。 |
| 用量模式 | 用量读取方式。`标准用量端点` 使用 CCR 标准账号端点；`HTTP JSON 请求` 手动配置一个 JSON 接口；`浏览器请求` 使用 CCR 内置浏览器登录态执行浏览器侧请求并映射 JSON 响应；`原始连接器 JSON` 直接编辑 connector 数组。 |
| 刷新间隔（毫秒） | 用量刷新间隔，单位毫秒。未填写时使用默认刷新间隔，最小有效间隔为 30000ms。 |

### 标准用量端点

该模式会尝试供应商侧的 CCR 标准账号端点，例如 `/.well-known/ccr/account` 和 `/v1/account/limits`。适合已经适配 CCR 标准格式的供应商或内置预设。

### HTTP JSON 请求

该模式适合供应商已有自己的余额或额度接口，且返回自定义 JSON 格式的情况。

| 字段 | 代表的能力 |
| --- | --- |
| 方法 | 用量请求方法，支持 `GET` 或 `POST`。 |
| 用量请求 URL | 用量接口地址。可以是完整 URL。请求会附带供应商 API Key，除非在 raw connector 中改成其他认证方式。 |
| 请求头 | 用量接口需要的额外请求头。不要在这里写固定的敏感认证头，优先使用供应商 API Key 认证。 |
| 请求体 | `POST` 请求体，必须是合法 JSON。 |
| 余额剩余字段 | 余额剩余值在响应 JSON 中的路径。 |
| 余额总额字段 | 余额总量或充值总额在响应 JSON 中的路径。 |
| 余额已用字段 | 已用余额在响应 JSON 中的路径。 |
| 余额单位 | 余额单位，例如 `USD`、`CNY` 或 `%`。 |
| 订阅剩余字段 | 套餐、订阅、tokens 或配额剩余量路径。 |
| 订阅上限字段 | 套餐、订阅、tokens 或配额总量路径。 |
| 订阅重置字段 | 套餐重置时间路径。可以返回 ISO 时间，也可以返回秒级或毫秒级时间戳。 |
| 订阅单位 | 套餐单位，例如 `tokens`、`requests`、`hours`。 |
| 状态字段 | 账号状态路径。支持 `ok`、`warning`、`critical`、`error`、`unsupported`。 |
| 消息字段 | 账号提示信息路径。适合展示供应商返回的错误、套餐说明或风控提示。 |
| 测试用量请求 | 立即请求用量接口并解析映射结果，方便在保存前验证字段路径。 |
| 响应字段 | 测试后列出响应 JSON 中可选字段。点击 `余额剩余`、`余额总额`、`余额已用`、`订阅剩余`、`订阅上限`、`重置时间` 可以把该路径快速填入对应字段。 |

### 浏览器请求

该模式适合用量接口依赖网页登录态、Cookie 或 localStorage 的情况。它保存为底层 `webcontent-json` connector，只在 CCR Desktop 可用；接口响应仍需是 JSON，后续字段映射继续使用下方的轻量 JSONPath。

| 字段 | 代表的能力 |
| --- | --- |
| 浏览器登录 URL | 点击 `打开登录浏览器` 时打开的登录页。登录态会保存在 CCR 内置浏览器分区。 |
| 浏览器存储 Origin | 隐藏浏览器请求前加载的 origin。它决定读取哪个 origin 下的 `localStorage` 和 `sessionStorage`。未填写时优先使用浏览器登录 URL 的 origin，其次使用用量请求 URL 的 origin。 |
| Fetch 凭据模式 | 浏览器 `fetch` 的 credentials 模式：`omit`、`include` 或 `same-origin`。认证通过 token 请求头发送且 API 返回 `Access-Control-Allow-Origin: *` 时使用 `omit`；只有接口需要 Cookie 且服务端返回精确网站 origin 时才使用 `include`。 |
| 浏览器超时（毫秒） | 加载 origin 和执行账号请求的超时时间。未填写时使用默认值。 |
| 浏览器请求头模板 | 隐藏浏览器执行 `fetch` 前动态渲染的请求头。值可以引用 `${localStorage.key}`、`${sessionStorage.key}`，或 `${localStorage["access-token"]}` 这种带特殊字符的 key。 |
| 打开登录浏览器 | 打开 CCR 内置浏览器，让用户在测试前完成登录。 |
| 从 Chrome 导入 | 为登录 URL、存储 Origin 和用量请求 URL 的域名创建 Chrome 登录态导入任务，并把 Cookie/localStorage 写入 CCR 内置浏览器分区。 |

浏览器请求不会携带供应商 API Key。请求会从浏览器存储 Origin 在内置浏览器执行 `fetch`，在那里渲染动态请求头，并按所选 Fetch 凭据模式处理 Cookie 等浏览器凭据。用量请求 URL 可以是另一个 origin，前提是目标 API 允许该网站 origin 跨域访问。

如果 `browser.credentials` 未配置，CCR 在配置了 `browser.headerTemplates` 时默认使用 `omit`，否则保持面向 Cookie 场景的旧默认值 `include`。

如果站点把 access token 存在 `localStorage`，raw connector 可以这样写：

```json
{
  "type": "webcontent-json",
  "endpoint": "https://api.vendor.example.com/account",
  "browser": {
    "credentials": "omit",
    "loginUrl": "https://vendor.example.com/login",
    "partition": "built-in-browser",
    "requestOrigin": "https://vendor.example.com",
    "headerTemplates": {
      "authorization": "Bearer ${localStorage.accessToken}"
    }
  },
  "mapping": {
    "meters": [
      {
        "id": "balance",
        "kind": "balance",
        "label": "Balance",
        "remaining": "$.balance.remaining",
        "unit": "USD"
      }
    ]
  }
}
```

字段路径支持 CCR 的轻量 JSONPath 语法：

| 写法 | 说明 |
| --- | --- |
| `$` | 整个响应对象 |
| `$.balance.remaining` | 读取对象字段 |
| `$.items[0].value` | 读取数组下标 |
| `$["weird-key"]` | 读取包含特殊字符的字段名 |
| `$.limits[?(@.type=="TOKENS")].remaining` | 在数组中查找第一个满足简单等值条件的对象 |
| `100 - $.data.percentage` | 数值字段支持简单减法表达式，常用于把“已用百分比”转换成“剩余百分比” |

### 原始连接器 JSON

`连接器 JSON` 允许直接编辑 `account.connectors` 数组，适合需要更复杂能力的供应商。

| 连接器类型 | 能力 |
| --- | --- |
| `standard` | 使用 CCR 标准账号端点。 |
| `http-json` | 请求一个 JSON 接口，并用 mapping 字段映射余额、套餐、状态和消息。 |
| `webcontent-json` | 使用 CCR Desktop 内置浏览器登录态执行浏览器侧请求并映射 JSON 响应。UI 中对应 `浏览器请求`。 |
| `plugin` | 调用已安装插件注册的账号用量 connector。 |
| `local-estimate` | 不请求远程接口，基于本地窗口配置展示估算额度。 |

点击 `插入示例` 会填入一个包含 `standard`、`http-json`、`webcontent-json`、`plugin` 和 `local-estimate` 的示例 connector 数组。

### 本地模型的用量与价格

本地兼容服务（如 llama.cpp）也会按配置中的供应商名称汇总 Token 用量。运行时协议/凭据别名会归一为该名称。GGUF 文件别名通常不在云端价格目录中，因此需要在模型元数据的 `pricing` 配置 `inputUsdPerMillionTokens` 和 `outputUsdPerMillionTokens` 才能计算自定义费用；两项均为每百万 Token 的美元价格。设置为 `0` 可明确表示本地推理不计 API 费用。没有价格时不推测机器、电力或托管成本；修复不会自动改写历史记录。

### 延迟工具加载兼容性

如果供应商 API 因不支持 deferred loader 而拒绝 `defer_loading`，请在供应商高级设置中关闭**延迟工具加载**，对应配置为 `supportsDeferredTools: false`。CCR 只在发往该供应商的尝试中移除工具声明上的这个标记，包括命名空间中的工具；完整工具定义和输入参数 schema 会保留。默认开启，回退供应商使用各自的设置。
