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
| 按需发现 | `deferred` | 打开 **按需发现** 后通过 `ccr-toolhub` 检索。关闭后仅供 Fusion 使用。 |
| 仅 Fusion | `fusion` | 不写入 Agent 的 MCP 配置。 |

按需发现默认关闭。MCP 工具页新增、导入和 `ccr mcp add` 默认使用直连，开启按需发现时默认使用按需模式。从 Fusion 新建的服务默认仅供 Fusion 使用。保存后，从 miwu 重新打开 Agent。仅添加可信服务，直连本地服务时 Agent 可以启动配置中的命令。

## 按需发现

有按需服务且开启发现后，Agent 可以调用 `tool_hub.resolve`，按任务、服务名或工具名搜索，再用 `tool_hub.invoke` 调用本会话已选中的工具。调用顺序由 Agent 决定。检索默认在本地完成，首次检索可能需要连接后端获取工具目录。

可选的检索模型只在本地匹配较弱、有歧义或没有命中时参与。此时任务、传入的上下文和候选工具名称及描述会发送给所选模型。留空即可仅使用本地检索。每次最多返回 1 到 20 个工具，默认 10 个。

## 兼容旧配置

服务列表以 `agent.mcpServers` 为准，读取时合并旧的 `toolHub.mcpServers`，重名时忽略大小写并优先采用前者。通过 MCP 工具页或 CLI 编辑服务列表后统一写入前者。没有 `mode` 的旧服务继续跟随 `toolHub.enabled`，开启时按需发现，关闭时仅供 Fusion 使用。旧链接 `settings.toolhub` 仍然可用。

## 内置浏览器自动化

> **构建选项说明**：**内置浏览器自动化** 与 **Chrome 登录态导入** 属于 `browser-tools` 可选构建特性，**默认精简构建中不包含**。如需使用，请使用完整构建（`npm run build:full` 或 `CCR_FEATURES=browser-tools` / `CCR_FEATURES=all`）。

在 **高级 → MCP 工具** 打开 **内置浏览器自动化**，保存后从 miwu 重新打开 Claude Code 或 Codex。浏览器以独立的 `ccr-browser-automation` 服务直连，使用当前配置方案的网关凭据。无需开启按需发现或配置检索模型。为兼容旧配置，开关仍保存在 `toolHub.browserAutomation`。关闭按需发现不会关闭浏览器。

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

- 看不到 `ccr-toolhub` 时，确认已开启按需发现且至少有一个按需服务。仅启用浏览器不会生成这个入口。
- 找不到工具时，确认服务可以列出工具，尝试使用准确的工具名，或为跨语言检索选择模型。
- Chrome 登录态导入一直等待时，确认已加载 `extension/chrome` 扩展并允许访问目标域名。
- 若 Codex 已有同名自定义服务，miwu 会保留原配置。请改用不同的服务名。
