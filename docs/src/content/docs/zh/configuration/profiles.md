---
title: Agent 配置
pageTitle: Agent 配置
eyebrow: 详细配置
lead: 通过 miwu 启动 Agent 或自动配置本机客户端，管理可用模型、档案级路由和多实例配置，验证请求是否到达网关。
---

## 配置流程

新安装预置的 **Claude Code** 和 **Codex** 均使用 miwu 隔离范围。添加供应商不会自动改写两个客户端的全局配置。已有档案保留原来的范围。

在 **工作台 → 配置** 的画布最左侧，使用 **Agents** 列管理档案。

1. 点击新增按钮选择 Agent（若尚未配置供应商，可在接入向导内直接新建供应商），填写档案名称、生效范围、入口模式与默认模型。
2. 点击任意 Agent 卡片即可在画布中聚焦它的连线，并在右侧滑出 **Agent 检查器** 编辑详细选项。
3. 在 Agent 卡片或检查器顶部点击 **启动 App** 或 **启动 CLI**。miwu 会启动网关，应用所选档案并打开客户端。再次点击停止按钮可关闭由 miwu 启动的进程。

## 选择接入方式

快速接入支持按名称、命令或别名搜索。列表中的 App 和 CLI 表示启动入口。选择客户端后设置生效范围，不可用的选项会显示原因。运行 `miwu agent types` 可查看全部类型和可用入口。

- **从 miwu 打开** 使用独立配置或启动参数，不修改客户端的全局配置。支持隔离时默认选用此方式。以 Copilot CLI 为例，先用 `miwu agent add copilot --name review --model lab/one` 创建档案，再运行 `miwu review`。请将 `lab/one` 换成 `miwu model list` 中的模型。Claude Desktop 使用单独的数据目录。
- **修改全局配置** 会更新客户端的本机配置，或通过客户端的本地服务添加 miwu 供应商。每个客户端同时只能启用一个全局档案，外部启动也会受到影响。需要运行后才能配置的客户端会先启动，再由 miwu 重试接入。插件会打开所属的 IDE。未找到程序时，可在档案中指定应用路径或命令行程序。AionUi、Cherry Studio、Cindy 和 Infinitary 需要在客户端确认。Grok App 需点击 miwu 旁的启用按钮，以保留原有登录状态。使用 CLI 时，运行 `miwu agent apply --confirm` 可重新应用启用的档案。
- **Claude Science** 的隔离档案使用独立用户目录，可能需要重新登录。全局档案由 miwu 在运行期间启动共享守护进程，外部窗口可以连接。请先退出已有服务。停用档案或退出 miwu 会停止该服务。
- **Cursor Private Inference** 需要支持私有推理的版本，miwu 会设置它的启动环境。普通 Cursor CLI 和 Devin 的原生模型切换无法把请求转给 miwu，因此没有接入入口。

## 验证首次接入

1. 启动网关，点击顶部网关地址，在 **Agent 接入状态** 中查看每个档案的配置写入结果。同名档案会显示各自的 ID。若写入失败，按提示检查文件和错误原因，修复后重启网关。
2. 从对应档案启动 Agent，或在客户端中选择网关模型并发送一条消息。真实调用可能产生费用。打开该档案的 **Agent 检查器 → 网关接入**，查看最近一次请求的时间、协议、状态码和可用的模型信息。
3. **请求已经过网关** 表示网关收到了使用该档案密钥的推理请求。若状态码为 4xx 或 5xx，仍需排查调用错误。若一直显示 **尚未收到请求**，请检查启动档案和直连设置。健康检查、模型列表和单独建立 WebSocket 连接都不算推理请求。

命令行可运行 `miwu gateway status`，在 `profileConnections` 中查看相同信息。接入状态只保留本次网关运行期间每个档案最近一次请求的元数据。关闭请求日志后仍可验证。网关由其他进程管理或无法唯一识别档案时，界面会提示无法确认。

## 有独立配置指南的 Agent

| Agent | 入口形态 | 允许范围 | 专属页面 |
| --- | --- | --- | --- |
| **Claude Code** | CLI & App | miwu 隔离 / 全局默认 | [Claude Code 接入与配置](../agents/claude-code/) |
| **Codex** | CLI & App | miwu 隔离 / 全局默认 | [Codex 接入与配置](../agents/codex/) |
| **Antigravity** | CLI & App | 隔离 / 全局 | [Antigravity 接入与配置](../agents/antigravity/) |
| **Grok CLI** | 仅 CLI | miwu 隔离 / 全局默认 | [Grok CLI 接入与配置](../agents/grok/) |
| **Kimi CLI** | 仅 CLI | miwu 隔离 / 全局默认 | [Kimi CLI 接入与配置](../agents/kimi/) |
| **Kilo CLI** | 仅 CLI | miwu 隔离 / 全局默认 | [Kilo Code 接入与配置](../agents/kilo/) |
| **OpenCode** | CLI & App | miwu 隔离 / 全局默认 | [OpenCode 接入与配置](../agents/opencode/) |
| **Pi** | 仅 CLI | miwu 隔离 / 全局默认 | [Pi 接入与配置](../agents/pi/) |
| **ZCode** | 仅 App | miwu 隔离 / 全局默认 | [ZCode 接入与配置](../agents/zcode/) |
| **WorkBuddy** | 仅 App | miwu 隔离 / 全局默认 | [WorkBuddy 接入与配置](../agents/workbuddy/) |
| **Claude Design** | 仅桌面端 App | 仅 miwu 隔离 | [Claude Design 接入与配置](../agents/claude-design/) |

> **Claude Design** 仅在 miwu 桌面端显示（Web 管理端不提供），并依赖包含 `product-apps` 特性的构建或已安装的对应插件。

## 生效范围：miwu 隔离 vs 全局默认

- **miwu 隔离（`miwu`，推荐）**：可从 miwu 启动的档案在 `<CONFIGDIR>/profiles/<slug>/` 下生成隔离配置，仅当你通过 miwu 启动该档案时生效，不修改本机默认配置文件。
- **全局默认（`global`）**：直接写入客户端的默认配置路径（如 `~/.claude/settings.json`、`~/.codex/config.toml`、`~/.config/opencode/opencode.jsonc`、`~/.config/kilo/kilo.jsonc`、`~/.zcode/...`、`~/.workbuddy/config.toml`），让在终端或桌面直接打开的客户端自动走 miwu。
  - 每个 Agent 仅允许**一个**已启用的全局默认档案。
  - 保存全局默认前，界面会预览即将写入的主要客户端配置文件；Claude Code 与 Codex 支持一键 **恢复原始设置**。

## 常用与进阶选项

除 **Claude Design** 外，所有 Agent 的 **Agent 检查器** 均支持以下能力：

- **允许模型列表（白名单）**：限制该档案可请求的模型集合，防止客户端误切换到未授权的高价模型。
- **档案级路由（Profile routing）**：仅针对当前档案生效的条件路由规则，优先级高于全局 `Router.rules`（档案级路由不支持本地脚本规则）。
- **自定义环境变量**：为该档案追加隔离的环境变量，启动 CLI 或 App 时自动注入。
- **自定义应用路径** 可用于 Claude App、ChatGPT/Codex App、Antigravity App、OpenCode App、WorkBuddy App 和 ZCode App。留空时由 miwu 自动探测。
- **Bot 绑定（可选）**：仅在使用 `MIWU_FEATURES=agentclaw`（或 `npm run build:full`）构建时显示，可把支持 App 形态的档案绑定到已配置的 IM Bot。

## 各 Agent 的专用设置

选中档案后打开 **高级**。可用字段随入口模式和生效范围变化。例如，选择 **修改全局配置** 后可以指定 Claude Code 的设置文件或 Codex 的配置目录。`MIWU_*` 变量控制 miwu 的启动行为。清空专用字段即可移除该档案的覆盖值。

| Agent | 可配置项 |
| --- | --- |
| [Claude Code](../agents/claude-code/) | 设置、环境变量、CLI 子代理、可执行文件和网关认证方式 |
| [Codex](https://developers.openai.com/codex/config-reference/) | 供应商 ID 和名称、配置目录或文件、CLI 路径。App 入口还可指定远端 CLI 认证文件与超时毫秒数 |
| Antigravity | `agy` 路径和 miwu 网关的 Pro、Flash、Flash Lite 档位。各档位默认沿用主模型，覆盖值须在允许模型列表内 |
| [Grok](https://docs.grok.com/build/settings/reference) | 配置来源目录、Agent 名称或路径、沙箱、记忆、子代理和 `.gitignore` 选项 |
| [Kimi](https://moonshotai.github.io/kimi-code/en/configuration/env-vars.html) | 配置来源目录、遥测开关和自定义请求头，每行一个请求头 |
| [Pi](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/environment-variables.md) | 跳过启动联网、提示缓存保留时间、终端超链接和图片协议 |
| [OpenCode](https://opencode.ai/docs/cli/) | 供应商、配置文件和数据库路径 |
| [Kilo](https://kilo.ai/docs/code-with-ai/platforms/cli) | 供应商、配置文件、遥测和终端鼠标选项 |
| WorkBuddy、ZCode | 供应商、配置文件、CLI 和 App 路径。WorkBuddy 系统默认档案还可指定配置目录 |
| Claude Design | 在基础页设置模型和路由，由插件连接客户端 |

## CLI 与 App 模式区别

- **CLI 启动**：使用 `miwu-app <配置名或 ID> [cli] [-- <参数>]`（桌面端）或 `miwu <配置名或 ID> [cli] [-- <参数>]`（npm CLI）。`antigravity`、`grok`、`kimi` 与 `pi` 在 CLI 模式下可自动拉起临时受管网关。
- **App 启动**：点击卡片启动按钮或使用 `app` 参数启动。miwu 会自动隔离 `userDataDir`（如 Claude App）或注入模型目录/使用量桥接（如 Codex App）。注意 **Antigravity App** 与 **OpenCode App** 启动前需先退出已运行的非 miwu 托管实例；`claude-code`（App）、`antigravity`（App）与 `zcode` 不接受追加的 Agent CLI 参数。

## 多开与故障恢复

- **多实例工作流**：为同一 Agent 创建多个 **miwu 隔离** 档案（例如“日常开发”与“代码审查”），分别绑定不同模型、允许模型白名单、档案路由或环境变量，互不干扰。
- **修复失效的模型选择**：当供应商或模型被停用/删除时，在删除确认弹窗中直接指定替代模型，或在 **配置** 画布重新连线。
- **恢复全局配置**：如全局默认供应商失效且需要回退，打开对应全局档案的 **Agent 检查器** 切换为 **miwu 隔离** 或点击 **恢复原始设置**。
