---
title: 供应商与连线配置
pageTitle: 供应商与连线配置
eyebrow: 详细配置
lead: 在配置工作台的五列关系图中管理供应商、模型、凭据池、用量查询与模型元数据，支持快速接入、拖拽连线、无密钥分享和安全替换删除。
---

## 五列关系图与工作台入口

**工作台 → 配置** 是 miwu 的默认主界面，以五列关系图直观展示请求流转结构：

```text
Agents  →  Routes  →  Providers  →  Models  →  Tools
```

- **拖拽连线**：可直接把 Agent / Route 拖拽连接到目标供应商或模型，也可把模型拖拽连接到 Fusion 工具。
- **顶部操作栏**：包含 **撤销上次编辑**（存在最近一次可撤销编辑时显示）、最近请求日志提取的 **模型异常徽标**、**路由预演**、**配置方案** 与 **全局规则**。
- **右侧滑出检查器**：点击任意 Agent、供应商或模型节点会滑出对应的检查器（**Agent 检查器** / **供应商检查器** / **模型检查器**），无需离开画布即可完成全部编辑；点击绑定模型则会打开右侧 **模型库** 抽屉。

## 快速接入供应商

点击 **Providers** 列新增按钮（或按 `⌘K` / `Ctrl+K`）进入快速接入面板：

- **智能粘贴输入框**：按优先级自动识别 `miwu://recipe`、cURL 命令、JSON 对象、`.env` / `export` 环境变量、官方 API Key 模式以及带协议路径的 URL。
- **自动本机发现**：静默扫描本机已登录 Agent（Claude Code、Codex、Grok CLI、Kimi CLI、OpenCode / OpenCode Go、ZCode）、本机推理服务（Ollama、LM Studio、vLLM、llama.cpp、MLX、SGLang）以及本地凭据（Shell RC、`.env`、Continue、Aider）。
- **预设画廊与自定义端点**：内置 30+ 预设（覆盖 OpenAI、Anthropic、Gemini、OpenRouter、NVIDIA、OpenCode Go、DeepSeek、小米 MiMo、Kimi Coding、智谱/Z.AI、MiniMax、Mistral、Moonshot、阿里百炼、硅基流动、七牛云 AI 等），支持 OpenRouter PKCE OAuth 登录及 New-API 中转自动识别。

## 从 CC Switch 或 Magpie 导入

在桌面端打开 **配置 → Providers → 新增**，点 **CC Switch** 或 **Magpie**。miwu 只在你选择来源后读取对应文件。也可以点 **选择文件**，使用另一台电脑拷贝来的配置。

| 来源 | 本机默认位置 | 可选文件 |
| --- | --- | --- |
| CC Switch | `~/.cc-switch/cc-switch.db` | SQLite 数据库、含供应商列名的 SQL 导出、旧版分应用 JSON 配置 |
| Magpie | `~/.config/magpie/providers.json`，设置了绝对路径 `XDG_CONFIG_HOME` 时使用其下的 `magpie/providers.json` | 明文 `providers.json`。若只有加密备份，请先在 Magpie 中恢复 |

1. 检查每个供应商的地址、协议、模型和密钥数量。预览不显示密钥，也不向供应商发请求。
2. 勾选所需条目，点击 **导入所选**。miwu 重新核对所选配置，一次保存全部新增项。地址、协议和密钥相同的连接会跳过，同名供应商自动加数字后缀。
3. 如果来源没有列出模型，在供应商检查器中刷新或手动添加模型，然后绑定到所需的 Agent 或路由。

CC Switch 支持 Claude、Codex、Gemini 和 OpenCode 等常用配置。Magpie 中可共用端点的多个密钥会组成密钥池，限定协议的密钥按可用端点分开导入。只迁移可用的 API Key 连接，跳过登录态、占位凭据和已停用的 Magpie 条目。不会导入脚本、MCP、路由组或切换 Agent。源文件可能含明文密钥，请妥善保管。

浏览器管理端不读取这两个工具的本机配置。也可以使用 [命令行](../../guides/cli/) 的 `miwu scan --from cc-switch` 或 `miwu scan --from magpie`。

## 供应商检查器

点击画布上的供应商卡片打开右侧 **供应商检查器**。顶部支持行内重命名（自动同步更新全部引用）、启用/停用开关、**分享无密钥方案链接**（生成 `miwu://recipe`）与安全删除。检查器包含 4 个标签页：

### 模型（Models）

- 搜索模型、点击刷新拉取远程 `/models` 目录、批量粘贴添加模型 ID。
- 按 **全部 / 已启用** 筛选并勾选启用模型；点击任意模型行进入 **模型检查器**。

### 连接（Connection）

- **API 地址**：上游基础 URL。
- **单 Key 与 API Key 池**：支持直接填写单条 Key，或切换为 **API Key 池**（支持 JSON 批量导入、逐条增删与启用控制）。每条凭据可展开高级配置设置 **优先级（priority）**、**权重（weight）** 与 **限额 JSON**（如 `{"rpm": 60, "tpm": 100000}`）。
- **冷却机制**：凭据返回 `401`、`403`、`429` 或 `5xx` 时自动冷却 **60 秒**，miwu 会自动切换到池中其他健康凭据。
- **测试连接**：手动向上游发送验证请求（可能产生少量费用）。

### 用量（Usage）

开启 **获取用量** 后可设置刷新间隔（默认 `300000 ms`，最小 `30000 ms`），并选择 4 种模式：

| 模式 | 说明 |
| --- | --- |
| **标准用量接口（`standard`）** | 自动探测 `/.well-known/miwu/account` 与 `/v1/account/limits`。 |
| **HTTP JSON 请求（`http-json`）** | 自定义方法、URL、请求头与请求体；提供 **测试用量请求**，可在返回 JSON 中直接点击字段自动填入余额、订阅剩余/总额/重置时间、状态与消息的 JSONPath 映射。 |
| **浏览器请求（`browser`）** | 复用 miwu 桌面端内置浏览器登录态（点击 **打开登录浏览器**，包含 `browser-tools` 特性的构建还支持 **从 Chrome 导入**），支持配置存储来源、`credentials`（`omit`/`include`/`same-origin`）、超时以及 `${localStorage.*}` 请求头模板。 |
| **原始连接器 JSON（`raw`）** | 直接编辑 `standard`、`http-json`、`webcontent-json`、`plugin` 或 `local-estimate` 连接器 JSON，内置 **New API 用户余额** 快捷模板。 |

### 高级（Advanced）

- **供应商级默认开关**：**延迟工具加载（`defer_loading`）**、**透传思考参数（`forwardThinkingParameters`）**、**自动拉取最新模型**。
- **默认协议**：配置该供应商默认支持的协议集合（`OpenAI Chat`、`OpenAI Responses`、`Anthropic Messages`、`Gemini Generate`、`Gemini Interactions`）。
- **额外请求体 / 额外请求头**：以 JSON 格式附加到发往该供应商的所有请求。
- 客户端和上游使用相同协议时，网关保留 **Agent 请求头** 中的会话 ID、SDK 版本等业务信息。供应商设置的同名请求头优先。转换协议时仅传递通用字段和适用的目标协议字段。本地认证凭据、Cookie、网关控制头和连接级字段不会透传。WebSocket 在握手时发送请求头。

## 模型检查器

点击具体模型打开 **模型检查器**，可对单个模型做细粒度调优：

- **快捷操作与诊断**：复制 `provider/model`、分享无密钥模型链接、查看被哪些 Agent 引用、应用社区兼容性配置或开源模型预设模板、从其他模型复制设置；若日志中发现该模型异常，提供一键诊断修复按钮。
- **协议与兼容性**：单独覆盖该模型的协议并点击 **测试此模型**；对 `defer_loading` 与 `forwardThinkingParameters` 支持三态覆盖（`继承供应商` / `强制启用` / `强制禁用`）。
- **OpenRouter 折扣路由**：OpenRouter 供应商的模型可启用内置 `openrouter-discount-provider-router` 折扣/高可用路由，并配置上游供应商黑名单。
- **能力与上下文**：点击 **挂载工具** 直接创建或编辑 Fusion 虚拟模型；设置上下文窗口、最大输出 Token、推理档位（`Low` / `Medium` / `High` / `Extra high` / `Max` / `Ultra`）以及能力勾选（图像、网页搜索、Fast Mode）。
- **模型级请求体覆盖**：以 JSON 覆盖该模型的额外请求体字段（界面会提示继承自供应商的默认值）。
- **定价与展示**：设置输入、输出、缓存读取、5 分钟/1 小时缓存写入单价（$/1M tokens），以及显示名称与 **模型描述（Description）**。

## 安全停用与删除

停用或删除正在被 Agent 档案、路由规则、备用链或 Fusion 工具引用的供应商时，miwu 会自动列出全部受影响位置，并要求你在弹窗中为这些模型选择 **替代模型**，确认后原子完成改绑并保存，避免配置失效。
