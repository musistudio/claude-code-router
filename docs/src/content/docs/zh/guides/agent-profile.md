---
title: 接入 Agent 配置
pageTitle: 接入 Agent 配置
eyebrow: 快速开始
lead: 在配置工作台为本机 Agent 绑定供应商与模型，从 miwu 启动 CLI 或桌面应用，并在诊断页确认请求经由网关转发。
---

## 通用建议

- 打开左侧 **工作台 → 配置**，在最左侧 **Agents** 列点击新增按钮（或点击预置的 **Claude Code** / **Codex** 卡片打开右侧 **Agent 检查器**）。
- 试用阶段优先选择 **miwu 隔离范围**（仅从 miwu 打开时生效），确认稳定后再考虑切换为 **全局默认**；应用全局默认前请先核对界面预览的主要客户端配置文件路径。
- 每个 Agent 仅允许一个已启用的全局默认档案。
- 支持多形态的 Agent（Claude Code、Codex、Antigravity、OpenCode）可选择入口模式（自动 / CLI / App）；Grok CLI、Kimi CLI、Kilo CLI、Pi 仅支持 CLI；ZCode、WorkBuddy、Claude Design 仅支持 App。
- 可直接在画布上将 Agent / Route 节点连线到目标供应商模型，或在 **Agent 检查器** / 右侧 **模型库** 中挑选模型。
- 启动命令按发行版区分：桌面端卡片复制的命令为 `miwu-app <配置名称>`，npm CLI 使用 `miwu <配置名称>`（配置名含空格时请加引号）。

## Claude Code

支持 **CLI** 与 **Claude 桌面应用**，支持 **miwu 隔离** 与 **全局默认**。

1. 点击预置的 **Claude Code** 卡片或新建档案，选择生效范围与入口模式。
2. 绑定默认模型，并按需在 **Agent 检查器** 中单独指定 Opus / Sonnet / Haiku / Fable 档位模型。
3. 保存后确保顶部标题栏网关处于运行状态，直接从卡片启动 App 或复制 CLI 启动命令。
4. 发送一条测试消息，在 **诊断 → 请求** 核对命中的供应商与模型；CLI 内可用 `/model` 切换 miwu 暴露的模型。

完整选项与安全限制见 [Claude Code 接入与配置](../../configuration/agents/claude-code/)。

## Codex

支持 **Codex CLI** 与 **ChatGPT / Codex 桌面应用**，支持 **miwu 隔离** 与 **全局默认**。

1. 点击预置的 **Codex** 卡片或新建档案，核对供应商 ID、供应商名称与默认模型。
2. 按需启用 **原生生图与图片编辑**（绑定 Images API 模型）、**显示全部会话**，或配置 **远端 Codex CLI** 查看远端限额与私有插件目录。
3. 保存并从卡片启动 CLI 或桌面应用（桌面应用中可直接查看当前模型供应商的余额与用量）。
4. 发送测试消息并在 **诊断 → 请求** 确认经由网关转发。

完整字段与远端访问说明见 [Codex 接入与配置](../../configuration/agents/codex/)。

## Antigravity

支持 **CLI（`agy`）** 与 **Antigravity 桌面应用**，仅支持 **miwu 隔离** 范围，且要求网关监听本机回环地址。

1. 新增 **Antigravity** 档案并绑定默认模型（miwu 会在启动时注入网关环境变量并将 Pro / Flash / Flash Lite 档位映射至所选模型）。
2. 保存后从卡片启动桌面应用，或在终端运行 `miwu "<配置名称>"` / `miwu-app "<配置名称>"`（CLI 模式会自动拉起临时受管网关）。
3. 启动桌面应用前请先完全退出本机已有 Antigravity 进程。

详见 [Antigravity 接入与配置](../../configuration/agents/antigravity/)。

## Grok CLI

仅支持 **CLI** 与 **miwu 隔离** 范围，不会修改全局 Grok 配置。

1. 新增 **Grok CLI** 档案并选择默认模型。
2. 保存后运行 `miwu-app "<配置名称>"`（桌面版）或 `miwu "<配置名称>"`（CLI）。网关未运行时会自动拉起临时共享服务并在最后会话退出后关闭。
3. 进入 Grok 后可使用 `/model` 切换 miwu 暴露的模型。

详见 [Grok CLI 接入与配置](../../configuration/agents/grok/)。

## Kimi CLI

仅支持 **CLI** 与 **miwu 隔离** 范围。

1. 新增 **Kimi CLI** 档案，设置默认模型并勾选一个或多个允许模型。
2. 保存后运行 `miwu-app "<配置名称>"` 或 `miwu "<配置名称>"`（支持自动拉起临时网关）。
3. 在 Kimi CLI 中使用 `/model` 切换已授权的模型。

详见 [Kimi CLI 接入与配置](../../configuration/agents/kimi/)。

## Kilo CLI

仅支持 **CLI**，支持 **miwu 隔离** 与 **全局默认**（写入 `~/.config/kilo/kilo.jsonc` 或隔离目录）。

1. 新增 **Kilo CLI** 档案并选择默认模型。
2. 保存后运行卡片复制的 CLI 命令启动，并在 **诊断 → 请求** 验证。

详见 [Kilo Code 接入与配置](../../configuration/agents/kilo/)。

## OpenCode

支持 **CLI** 与 **OpenCode 桌面应用**，支持 **miwu 隔离** 与 **全局默认**（写入 `opencode.jsonc`）。

1. 新增 **OpenCode** 档案，确认供应商 ID、供应商名称与默认模型。
2. 保存后运行 CLI 命令，或通过 miwu 桌面端卡片直接打开 OpenCode App（若本机已存在非 miwu 托管的 OpenCode 窗口，需先关闭）。

详见 [OpenCode 接入与配置](../../configuration/agents/opencode/)。

## Pi

仅支持 **CLI** 与 **miwu 隔离** 范围（使用 OpenAI Responses 协议，写入隔离的 `models.json`）。

1. 新增 **Pi** 档案并选择默认模型。
2. 保存后运行 `miwu-app "<配置名称>"` 或 `miwu "<配置名称>"`（支持自动拉起临时网关）。

详见 [Pi 接入与配置](../../configuration/agents/pi/)。

## ZCode

仅支持 **App**，支持 **miwu 隔离** 与 **全局默认**。

1. 新增 **ZCode** 档案，确认默认模型、供应商 ID 与供应商名称。
2. 保存后点击卡片上的启动按钮打开 ZCode。

详见 [ZCode 接入与配置](../../configuration/agents/zcode/)。

## WorkBuddy

仅支持 **App**，支持 **miwu 隔离** 与 **全局默认**。

1. 新增 **WorkBuddy** 档案，确认默认模型、供应商 ID、供应商名称与可选的允许模型列表。
2. 保存后点击卡片上的启动按钮打开 WorkBuddy。

详见 [WorkBuddy 接入与配置](../../configuration/agents/workbuddy/)。

## Claude Design

仅支持 **miwu 桌面端 App**（Web 管理端不展示），固定为 **miwu 隔离** 范围，并需使用包含 `product-apps` 特性或对应插件的构建。

1. 在桌面端新增 **Claude Design** 档案（无需预先绑定固定模型，请求遵循网关路由配置）。
2. 保存后直接从卡片启动内置的 Claude Design 应用窗口。

详见 [Claude Design 接入与配置](../../configuration/agents/claude-design/)。
