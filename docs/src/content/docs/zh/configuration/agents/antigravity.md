---
title: Antigravity 接入与配置
pageTitle: Antigravity
eyebrow: 详细配置
lead: "用一个 miwu 档案启动 Antigravity 桌面应用和 agy 命令行客户端。"
---

## 创建档案

1. 安装支持 [Google 网关模式](https://docs.cloud.google.com/gemini/enterprise/docs/ai-developer-tools/connect-enterprise-gateway) 和 OpenAI Chat Completions 的 Antigravity App 或 CLI。在 miwu 中配置至少一个可用模型。
2. 打开左侧 **工作台 → 配置**，在 **Agents** 列点击新增按钮并选择 **Antigravity**。默认同时启用 CLI 和 App，也可以只启用其中一个。
3. 选择默认模型。如需限制可选模型，在右侧 **Agent 检查器** 中设置 **允许模型列表**。miwu 会把默认模型放在列表首位，并将后台任务的三个模型档位指向它。
4. 保存后从档案卡片启动 App 或复制 CLI 命令。发送一条消息，在 **诊断 → 请求** 中核对供应商和模型。

## 从终端启动

以下示例使用名为 `Antigravity` 的档案。使用桌面版时将 `miwu` 换为 `miwu-app`。

```sh
miwu Antigravity app
miwu Antigravity cli
miwu Antigravity cli -- models
miwu Antigravity cli -- --model provider/model -p "你好"
```

## 网页和图片搜索

在 **高级 → MCP 工具 → 内置工具** 开启 **联网搜索**，选择搜索类型并重新启动档案。即使上游只支持函数调用，`search_web` 也能返回网页摘要和来源。可用“搜索富士山的图片并附上来源”验证图片查询。图片搜索支持 Brave、Tavily 或使用 Bing 的桌面内置浏览器。

在同一页面选择图片模型后，重新打开档案即可通过 `miwu-tools` 使用 `generate_image` 和 `edit_image`。启用 **读取网页正文** 可使用 `read_url_content`。在 **MCP 服务** 中开启 **服务端调用** 的远程工具会按 `服务名__工具名` 列出。详情见 [MCP 工具](../../toolhub/)。

## 启动与排查

- **桌面应用**。切换档案前请完全退出已有实例。macOS 可在高级设置的 `APP_PATH` 中填写 `/Applications/Antigravity.app` 或可执行文件路径。已由 miwu 启动的实例可以从档案卡片停止。
- **CLI**。miwu 在 `PATH` 和 `~/.local/bin` 中查找 `agy`。如需自定义路径，在档案环境变量中设置 `MIWU_AGY_BIN`。miwu 传入 `--no-server`，防止共享服务复用其他档案的密钥。不要同时传入 `--server`。
- **网关**。miwu 使用 `AGY_LLM_GATEWAY_*` 环境变量传入本地网关地址、档案密钥和模型列表，使用 OpenAI Chat Completions 协议。建议让 miwu 监听 `127.0.0.1`。管理员配置的网关可能优先于这些变量。
- **从 miwu 打开** 使用独立用户目录和应用数据目录，不改写全局配置。首次启动时可能需要重新登录。
- **修改全局配置** 会把网关、档案密钥和模型列表写入 `~/.gemini/config/config.json`，同时影响直接启动的新版 App 和 CLI。请重启已有实例。停用时，miwu 恢复未被其他程序修改的网关和模型字段，并保留新增的插件设置。
