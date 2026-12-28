---
title: MCP 工具
pageTitle: MCP 工具
eyebrow: MCP 工具
lead: 在同一处管理 Claude Code、Codex 和 Fusion 共用的 MCP 服务。常用服务可以直连，低频工具可以按需查找。
---

## 选择接入方式

打开 **高级 → MCP 工具**，添加服务或导入 JSON。每个服务都可用于 Fusion，只有在模型中绑定工具后该模型才会使用它。**Agent 接入** 决定托管的 Claude Code 和 Codex 能直接看到什么。

| 接入方式 | 配置值 | Agent 侧行为 |
| --- | --- | --- |
| 直连 | `direct` | 直接列出该服务的工具，不受按需发现开关影响。 |
| 按需发现 | `deferred` | 打开 **按需发现** 后由所选工具搜索模式决定如何加载。关闭后仅供 Fusion 使用。 |
| 仅 Fusion | `fusion` | 不写入 Agent 的 MCP 配置。 |

按需发现默认关闭。MCP 工具页新增、导入和 `miwu mcp add` 默认使用直连，开启按需发现时默认使用按需模式。从 Fusion 新建的服务默认仅供 Fusion 使用。保存后，从 miwu 重新打开 Agent。仅添加可信服务，直连本地服务时 Agent 可以启动配置中的命令。

## 工具搜索模式

在 **高级 → MCP 工具** 开启 **按需发现**，把低频服务设为 **按需发现**，保存后从 miwu 重新打开 Agent。推荐先用 **自动**。第三方模型至少需要支持普通函数调用。

| 工具搜索模式 | `toolHub.searchMode` | 行为 |
| --- | --- | --- |
| 自动 | `auto` | 客户端和上游协议相同且支持延迟加载时保留原生搜索。跨协议或模型不支持时由网关转换。未指定接入方式的旧服务继续通过 MCP 代理接入。 |
| 客户端原生 | `native` | 按原名注册服务，工具发现交给客户端。 |
| 网关兼容 | `gateway` | 即使上游声明支持原生搜索，也把搜索转换为普通函数调用。 |
| MCP 代理 | `mcp` | 通过 `miwu-toolhub` 的 `tool_hub.resolve` 和 `tool_hub.invoke` 搜索和执行工具。适合没有客户端搜索能力的 Agent。 |

如果供应商提供兼容接口却拒绝 `defer_loading` 或 `tool_search`，可将该供应商或模型的 `supportsDeferredTools` 设为 `false`，也可选 **网关兼容**。自动模式根据协议和配置判断，不会发送额外探测请求。

网关会把 Claude Code 返回的工具引用和 Codex 返回的工具定义加入后续请求。实际调用交回客户端，保留原始工具名、命名空间和审批流程。按原名注册的本地服务可能在客户端启动时就连接，延迟加载控制的是发送给模型的工具定义。

如果客户端通过 HTTP 提交了延迟工具目录，但没有提供搜索入口，网关会提供本地 BM25 检索。一次请求最多执行四次检索，每次检索可能增加一次模型请求。网关只能搜索客户端提交的工具。没有客户端搜索入口的 WebSocket 请求和带 `safeguards` 的请求会直接发送工具定义。

网关本地检索和 MCP 代理每次最多返回 1 到 20 个工具，默认 10 个。客户端搜索的数量由客户端控制。仅 MCP 代理可选配辅助检索模型，本地匹配较弱、有歧义或没有命中时，会把任务、传入的上下文和候选工具名称及描述发送给所选模型。留空即可仅使用本地检索。

## 服务端工具

在 **高级 → MCP 工具 → 服务端工具** 将 **联网搜索补齐** 设为 **自动（原生优先）**，选择搜索服务，保存后重新打开 Agent。此功能默认关闭，可独立于 **按需发现** 使用。第三方模型需要支持普通函数调用。

支持 Claude Messages 的 `web_search`、Codex Responses 的 `web_search` 和 `web_search_preview`、Chat Completions 的 `web_search_options`，以及 Gemini `generateContent` 的 `googleSearch` 或 `google_search`。客户端本地工具仍按原有权限运行。

- 桌面端可以选 **内置浏览器**，无需额外的搜索 API 密钥。CLI 和 Web 网关可以选 Brave、Bing、Google CSE、Serper、SerpAPI、Serply、Tavily 或 Exa。密钥留空时读取网关环境变量。
- 使用 Codex 时，如需联网，可打开 **Codex 实时搜索**。它只会给尚未设置 `web_search` 的托管 Codex 档案写入 `"live"`。已有的 `"disabled"` 或 `"cached"` 会保留。只用缓存的请求只查当前网关中同一 API Key 过去 15 分钟内的匹配结果，未命中会报告失败。
- **Antigravity** 由客户端执行 `search_web`，继续使用原有的权限检查。ToolHub 识别已认证档案发出的搜索子请求，将搜索词和可选的 `site:` 域名交给所选服务，并返回摘要和来源。普通聊天不会触发搜索。OpenAI 模式下，模型可用 `images: 富士山` 请求图片。
- **图片搜索** 支持 Brave、Tavily 和桌面内置浏览器的 Bing。Codex 使用 `search_content_types` 声明图片能力，Responses 客户端在 `include` 中添加 `web_search_call.results` 可获取结构化结果。Gemini 支持 `searchTypes.imageSearch` 和 Antigravity 的 `enhancedContent.imageSearch`。结果包含原图链接及服务提供的来源页、缩略图和描述。ToolHub 不下载原图。图文混合请求可能触发两次搜索。
- 打开 **读取网页正文** 后，Claude 可使用服务端 `web_fetch`，Codex 可使用 `open_page` 和 `find_in_page`。页内查找按字面匹配，忽略大小写，返回最多 10 段上下文。同一请求内复用已读取的正文。仅缓存模式下不开放网页读取。
- **内置提取** 适用于所有搜索服务。网关直接连接用户消息或本次搜索结果中的公开 HTTP(S) 网址，检查域名、DNS 和重定向，不携带 Cookie、不执行网页脚本。支持 2 MiB 以内的静态 HTML、纯文本和 Markdown，最多保留 256,000 个字符供查找。使用 Tavily 搜索时还可选择 **Tavily Extract**，网址会发送给 Tavily。已有的 Tavily 正文读取配置继续使用 Tavily Extract。
- **始终使用 ToolHub** 会强制接管支持的声明。自动模式根据路由后的协议、模型的 `capabilities.webSearch` 和官方端点判断是否保留原生搜索。Fusion 的专用搜索配置仍然优先。

联网搜索和第三方提取可能产生费用。每轮每种工具最多调用 4 次，合计最多 6 次，并遵守请求中更低的次数上限。每次工具调用后可能增加一次模型请求。Responses 和 Gemini 的工具轮次会在完整接收后再转发，可能增加首字延迟。

下面的配置可用于桌面端。

```json
{
  "toolHub": {
    "serverTools": {
      "mode": "auto",
      "webSearch": { "provider": "browser", "resultCount": 5, "timeoutMs": 30000 },
      "webFetch": true,
      "pageReader": "builtin",
      "codexLive": true
    }
  }
}
```

### 图片生成与编辑

在 **服务端工具 → 图片生成与编辑** 选择已配置的 Images API 模型，保存并重新打开 Agent。此操作会启用媒体服务。图片工具和远程 MCP 均默认关闭，可独立于联网搜索和按需发现使用。

- **Claude Code、Codex 和 Antigravity** 可以通过本地 `miwu-tools` MCP 服务调用 `generate_image` 和 `edit_image`。工具返回本机文件路径。编辑时只允许读取媒体服务许可目录内的 1 至 3 张图片。客户端负责工具确认，请保留权限提示。
- **Codex** 发出的原生图片请求优先使用档案中已启用的专用图片模型，其次使用这里的模型。有专用模型的档案不会重复列出 MCP 图片工具。
- **Responses API** 客户端可声明 `{"type":"image_generation","action":"auto"}`，或指定 `generate`、`edit`。每轮最多生成一张图，通过 `image_generation_call.result` 返回 Base64。编辑支持内联 PNG、JPEG、WebP。转换为其他协议时，还可以在同一网关密钥下引用已保存的上一轮图片。网关历史受容量和有效期限制，较大的图片请重新以内联形式发送。当前不支持遮罩、透明背景和渐进预览。

图片服务商会收到提示词及编辑用图，调用可能产生费用。

### 远程 MCP

先在 **MCP 工具** 添加可信的 Streamable HTTP 或 SSE 服务，再在 **远程 MCP 访问** 中逐项授权。授权允许网关客户端调用该服务并使用已配置的凭证。请求必须匹配登记的名称和 URL。仅选择你愿意向网关调用方开放的服务。此处不支持 stdio、自定义请求头或托管连接器 ID。

- **Claude Messages** 使用 `mcp_servers` 和同名的 `mcp_toolset`，可用 `default_config`、`configs` 控制工具启用和延迟加载。调用及结果以 `mcp_tool_use` 和 `mcp_tool_result` 返回。
- **Responses** 使用 `type: "mcp"`、`server_label`、`server_url` 和可选的 `allowed_tools`。默认先返回 `mcp_approval_request`，由客户端确认。下一轮重发同一服务声明和凭证，提交包含 `approval_request_id` 与布尔值 `approve` 的 `mcp_approval_response`。审批与密钥、服务及原始参数绑定，10 分钟内有效，使用一次即失效。仅在可信场景下调整 `require_approval`。
- **Antigravity** 在 `miwu-tools` 中按 `服务名__工具名` 发现获授权的工具，由客户端负责确认。远程 MCP 的服务端适配支持文本和结构化结果。

以下示例假设已配置图片模型 `paint/gpt-image-1` 和远程服务 `lab`。这些字段可合并到已有配置中。

```json
{
  "mediaTools": { "enabled": true },
  "toolHub": {
    "serverTools": {
      "imageModel": "paint/gpt-image-1",
      "remoteMcpServers": ["lab"]
    }
  }
}
```

## 兼容旧配置

服务列表以 `agent.mcpServers` 为准，读取时合并旧的 `toolHub.mcpServers`，重名时忽略大小写并优先采用前者。通过 MCP 工具页或 CLI 编辑服务列表后统一写入前者。没有 `mode` 的旧服务继续跟随 `toolHub.enabled`，开启时按需发现，关闭时仅供 Fusion 使用。旧链接 `settings.toolhub` 仍然可用。

## 内置浏览器自动化

> **构建选项说明**：**内置浏览器自动化** 与 **Chrome 登录态导入** 属于 `browser-tools` 可选构建特性，**默认精简构建中不包含**。如需使用，请使用完整构建（`npm run build:full` 或 `MIWU_FEATURES=browser-tools` / `MIWU_FEATURES=all`）。

在 **高级 → MCP 工具** 打开 **内置浏览器自动化**，保存后从 miwu 重新打开 Claude Code 或 Codex。浏览器以独立的 `miwu-browser-automation` 服务直连，使用当前配置方案的网关凭据。无需开启按需发现或配置检索模型。为兼容旧配置，开关仍保存在 `toolHub.browserAutomation`。关闭按需发现不会关闭浏览器。

内置浏览器自动化适合让 Agent 处理需要真实浏览器状态的任务，例如打开网站、读取页面、填写表单、点击按钮、在页面中滚动，或在没有专用业务能力时完成下单、预约、查询、结账等网页流程。开启后 Agent 可以：

- 打开或附加内置浏览器标签页、导航 URL 或搜索词。
- 读取页面内容，并找到按钮、链接、输入框等页面元素。
- 点击、输入、选择、按键和滚动页面元素。
- 等待页面加载、跳转、弹窗或人类接管结果，再继续后续步骤。
- 在登录、验证码、CAPTCHA、人机验证或人工确认时请求用户接管。

当网页流程需要登录、验证码、CAPTCHA、人机验证或人工确认时，miwu 会显示内置浏览器窗口，并在顶部工具栏提示用户需要完成的步骤。用户点击 **Done** 或 **Hide** 后，Agent 会收到结果并继续执行。接管等待最长支持 10 分钟。

### Chrome 登录态导入扩展

内置浏览器自动化还支持把系统 Chrome 中指定域名的登录状态导入 miwu 内置浏览器。这样 Agent 处理网页任务时，可以复用你已经在 Chrome 中登录过的网站状态。该能力需要安装仓库里的 Chrome 解包扩展：`extension/chrome`。

安装方式：

1. 在 Chrome 打开 `chrome://extensions`。
2. 开启 **Developer mode**。
3. 点击 **Load unpacked**。
4. 选择仓库中的 `extension/chrome` 目录。

导入流程：

1. 当任务需要复用 Chrome 登录状态时，Agent 会请求导入；用户也可以在 miwu 内置浏览器工具栏点击钥匙按钮主动发起。
2. miwu 创建一次性导入任务，并打开确认页。请使用已安装扩展的 Chrome 打开确认页 URL。
3. 如果确认页没有在 Chrome 中打开，请复制 miwu 弹窗里的 **Extension import URL**，打开 Chrome 里的 miwu Login Import 扩展弹窗，粘贴该 URL 后点击 **Import Selected Domains**。
4. 用户在确认页检查要导入的域名，点击 **Confirm and Import**，或在扩展弹窗中确认导入。
5. Chrome 扩展读取这些域名的 cookies 和 localStorage，提交给 miwu；完成后 Agent 可以继续使用内置浏览器执行任务。

扩展只读取 miwu 导入任务列出的域名，不会枚举 Chrome 中的全部 cookies。读取 localStorage 时，扩展会临时打开对应 origin 的非激活标签页，读取后自动关闭。若确认页提示扩展没有站点访问权限，请在 Chrome 扩展设置中允许该扩展访问目标域名，然后重新加载解包扩展再重试。

> 注意：内置浏览器自动化依赖 miwu Desktop 的内置浏览器，只在桌面端可用。CLI、服务器部署或纯 Web 环境没有这项内置能力，请改用外部浏览器自动化 MCP server。

## 添加 MCP Server

### stdio

`stdio` 适合本地命令行 MCP server。需要填写：

- **Command**：启动命令，例如 `npx`、`node`、`python`。
- **Arguments**：命令参数。
- **Working directory**：可选工作目录。
- **Stdio message mode**：默认使用 `newline-json`（MCP stdio 传输标准分帧）；仅对要求带消息头前缀的 LSP 风格 server 选择 `content-length`。
- **Environment variables**：只放这个 MCP server 需要的变量。

### streamable-http / sse

远程 MCP server 需要填写 URL。鉴权可以使用：

- **API key**：直接保存在配置中。
- **API key env**：从环境变量读取。
- **Headers**：添加自定义请求头。

如果远程服务启动慢或请求耗时长，可以单独调高该 server 的 **Startup timeout** 或 **Request timeout**。

按需发现的超时范围为 8000 到 300000 毫秒，默认 60000。后端超时时间更长时会相应延长。支持导入单个服务对象、数组、`mcpServers` 或 `mcp_servers`。

### Parallel Search 示例

[Parallel Search MCP](https://docs.parallel.ai/integrations/mcp/search-mcp) 提供公开网页搜索（`web_search`）和网页内容提取（`web_fetch`），无需 Parallel 账号或 API Key。免费访问有速率限制。

在 **高级 → MCP 工具** 中，使用 **导入 JSON** 添加此远程服务：

```json
{
  "mcpServers": [
    {
      "name": "parallel-search",
      "transport": "streamable-http",
      "url": "https://search.parallel.ai/mcp"
    }
  ]
}
```

匿名访问时，将 **API key**、**API key env** 和 **Headers** 留空。保存并重新打开 Agent 后，可以让它查找并阅读公开网页。搜索词、请求的 URL 和提供的上下文会发送给 Parallel。删除此服务并重新打开 Agent 即可移除连接。

## JSON 示例

```json
{
  "toolHub": {
    "enabled": true,
    "searchMode": "auto",
    "browserAutomation": false,
    "maxTools": 10,
    "requestTimeoutMs": 60000
  },
  "agent": {
    "mcpServers": [
      {
        "name": "filesystem",
        "mode": "direct",
        "transport": "stdio",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]
      },
      {
        "name": "parallel-search",
        "mode": "deferred",
        "transport": "streamable-http",
        "url": "https://search.parallel.ai/mcp"
      }
    ]
  }
}
```

导入 MCP JSON 时也可以使用常见格式：

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]
    }
  }
}
```

## 排查

- 只有通过 MCP 代理接入的服务需要 `miwu-toolhub`。其他模式请在客户端检查原始服务名。
- 找不到工具时，确认服务可以列出工具，尝试使用准确的工具名，或为跨语言检索选择模型。
- Chrome 登录态导入一直等待时，确认已加载 `extension/chrome` 扩展并允许访问目标域名。
- 若 Codex 已有同名自定义服务，miwu 会保留原配置。请改用不同的服务名。
