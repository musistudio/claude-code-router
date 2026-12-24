---
title: Antigravity 接入与配置
pageTitle: Antigravity
eyebrow: 详细配置
lead: "用一个 CCR 档案启动 Antigravity 桌面应用和 agy 命令行客户端。"
---

## 创建档案

1. 安装支持 [Google 网关模式](https://docs.cloud.google.com/gemini/enterprise/docs/ai-developer-tools/connect-enterprise-gateway) 和 OpenAI Chat Completions 的 Antigravity App 或 CLI。在 CCR 中配置至少一个可用模型。
2. 打开 **Agent 配置档案**。首次接入时，在 **接入 Agent** 下点击彩色的 **Antigravity** 图标。已有档案时，点击 **添加配置**，在 **Agent** 下拉菜单中选择 **Antigravity**。默认同时启用 CLI 和 App，也可以只启用其中一个。
3. 选择默认模型。如需限制可选模型，在 **高级设置** 中设置 **允许模型列表**。CCR 会把默认模型放在列表首位，并将后台任务的三个模型档位指向它。
4. 保存后从档案卡片启动 App 或复制 CLI 命令。发送一条消息，在请求日志中核对供应商和模型。

## 从终端启动

以下示例使用名为 `Antigravity` 的档案。使用桌面版时将 `ccr` 换为 `ccr-app`。

```sh
ccr Antigravity app
ccr Antigravity cli
ccr Antigravity cli -- models
ccr Antigravity cli -- --model provider/model -p "你好"
```

## 启动与排查

- **桌面应用**。切换档案前请完全退出已有实例。macOS 可在高级设置的 `APP_PATH` 中填写 `/Applications/Antigravity.app` 或可执行文件路径。已由 CCR 启动的实例可以从档案卡片停止。
- **CLI**。CCR 在 `PATH` 和 `~/.local/bin` 中查找 `agy`。如需自定义路径，在档案环境变量中设置 `CCR_AGY_BIN`。CCR 传入 `--no-server`，防止共享服务复用其他档案的密钥。不要同时传入 `--server`。
- **网关**。CCR 使用 `AGY_LLM_GATEWAY_*` 环境变量传入本地网关地址、档案密钥和模型列表，使用 OpenAI Chat Completions 协议。建议让 CCR 监听 `127.0.0.1`。管理员配置的网关可能优先于这些变量。
- **生效范围**。设置仅对从 CCR 启动的进程生效。CCR 不改写 `~/.gemini/config/config.json`。直接从 Dock 启动或在终端运行 `agy` 会继续使用原有配置。
