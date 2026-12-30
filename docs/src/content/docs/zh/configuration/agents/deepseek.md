---
title: DeepSeek Harness 接入与配置
pageTitle: DeepSeek Harness
eyebrow: 详细配置
lead: "把官方 DeepSeek Harness CLI（dsh）接入 CCR。它仅支持 CLI，且始终限定为从 CCR 打开的会话。"
---

## 适用场景

DeepSeek Harness（`@deepseek-ai/dsh`，命令 `dsh`）是 DeepSeek 官方 Agent Harness。在 CCR 中它 **仅支持 CLI**，且始终使用 **仅从 CCR 打开时生效**。

CCR 会使用独立的 `DSH_HOME`（位于 CCR 配置档案目录下）和自动生成的 `--patch` 覆盖层启动 `dsh`，不会修改你日常使用的 `~/.dsh` 配置档案、补丁、会话或凭据。

> 第一次使用 CCR？请先接入供应商和模型。参见[接入供应商](/guides/provider/)与 [Agent 配置总览](/configuration/profiles/)。

## 前置条件

1. CCR Desktop 正在运行，且已配置至少一个供应商与模型。
2. 已安装 DeepSeek Harness，且 `dsh` 在 `PATH` 中可用（例如 `npm install -g @deepseek-ai/dsh`）。
3. 进入 **Agent 配置**，点击 **添加配置**。

## 创建配置

1. 在 **Agent 配置** 点击 **添加配置**，选择 **DeepSeek Harness**。
2. 填写 **配置名称**（例如 `DeepSeek Harness - Work`）。
3. 选择 **DeepSeek 模型**。留空时 CCR 会使用配置中的首个可用模型或默认启用模型。
4. 高级环境设置通常留空，只有本机需要覆盖时才填写，例如用 `CCR_DEEPSEEK_BIN` 指定 `dsh` 可执行文件。
5. **保存**，然后复制并运行配置卡片上的命令。

## 启动与协议

通过 CLI 运行 `ccr "<配置名称>"`（桌面端使用 `ccr-app "<配置名称>"`）时，默认启动 `dsh web` 并加载 CCR 的补丁覆盖层。

需要执行一次性任务时，传入官方 `headless` 配置和任务文本：

```text
ccr "DeepSeek Harness - Work" headless "run the tests"
```

生成的覆盖层通过 DSH 原生 `llm-pi-ai` 自定义供应商配置：

- `api: openai-completions`
- `baseURL`：CCR 网关 `http://<gateway-host>:<gateway-port>/v1`，使用 `/v1/chat/completions`
- `apiKeyEnv: CCR_DEEPSEEK_API_KEY`，由 CCR 启动包装脚本通过环境变量提供，不把密钥写入配置文件
- `agent-default-model` 指向所选 CCR 模型；配置了可用模型列表时一并暴露这些模型

## 配置项详解

| 字段 | 如何配置 | 效果 |
| --- | --- | --- |
| Agent | 选择 **DeepSeek Harness** | 在 CCR 中创建 DeepSeek Harness 启动入口。 |
| 配置名称 | 自由文本，例如 `DeepSeek Harness - Work` | 标识该配置。 |
| 启用 | 开关 | 关闭的配置不会被应用，也不会出现在启动入口。 |
| DeepSeek 模型 | 供应商模型或 Fusion 模型 | DSH 启动时使用的默认模型。 |
| 可用模型 | 一个或多个供应商/Fusion 模型 | 暴露到 DSH 路由的模型列表，默认模型始终包含在内。 |
| 环境变量 | 键值对 | 可选高级设置；`DSH_HOME` 和 `CCR_DEEPSEEK_API_KEY` 由 CCR 管理。 |

## 验证

1. 使用 `ccr "<配置名称>"` 启动配置。
2. 在 DSH（Web UI 或 `headless`）中发送一条消息。
3. 打开 CCR 的 **请求日志**，确认请求带有 DeepSeek Harness 客户端标记并经过网关。

## 常见问题

- **找不到 `dsh`**：请安装 `@deepseek-ai/dsh`，或在配置环境变量中设置 `CCR_DEEPSEEK_BIN` / `DSH_BIN`。
- **模型缺失或被拒绝**：确认所选模型存在于已启用的 CCR 供应商中，然后重新保存配置。
- **直接运行 `dsh` 没有经过 CCR**：这是预期行为；DeepSeek Harness 配置只隔离作用于 CCR 启动的会话，不会修改系统默认的 `~/.dsh` 配置。
- **配置兼容性**：DeepSeek Harness 处于开发者预览阶段，后续版本可能调整补丁格式。若 DSH 报配置错误，请更新 CCR 并重新保存配置。
