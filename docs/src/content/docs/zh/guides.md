---
title: miwu 快速开始
pageTitle: 快速开始
eyebrow: 快速开始
lead: miwu 的首次上手路径：安装并启动服务、在配置工作台接入第一个供应商、连接 Agent 并启动、最后在诊断页确认请求经由网关转发。
---

## 安装并启动 miwu

miwu 提供三种发行方式：桌面应用、需要 Node.js 22.16+（22.x）或 24+ 的 npm CLI，以及 Docker 单入口部署。

| 方式 | 启动入口 | 默认管理地址 | 默认模型网关 |
| --- | --- | --- | --- |
| 桌面应用 | 应用窗口 / `miwu-app` | 应用内窗口 | `http://127.0.0.1:3456` |
| npm CLI | `miwu ui` / `miwu serve` | `http://127.0.0.1:3458` | `http://127.0.0.1:3456` |
| Docker | `npm run docker:compose:up` | 与网关共用 `http://127.0.0.1:3458` | 与管理界面共用 Nginx 入口 |

打开 miwu 后，默认进入左侧 **工作台 → 配置** 页面，并已内置 `Claude Code` 与 `Codex` 两个默认全局档案。顶部标题栏居中显示 **启动服务 / 暂停服务** 按钮与网关地址气泡。

安装步骤见 [安装并启动 miwu](install/)；完整命令见 [CLI 安装与命令参考](cli/)；容器部署见 [Docker 部署](docker/)。

## 接入供应商

供应商是 miwu 转发请求的上游模型服务，支持 OpenAI、Anthropic、Gemini、OpenRouter、DeepSeek、Z.AI、百炼以及任何兼容协议的自建或本地服务（Ollama、LM Studio、vLLM 等）。

1. 在左侧进入 **工作台 → 配置**（或按 `⌘K` / `Ctrl+K` 快速跳转），点击添加供应商按钮打开快速接入面板。
2. 选择任一接入方式：
   - **智能粘贴**：在顶部输入框直接粘贴 API Key、cURL 命令、JSON 配置、`.env` 环境变量、服务 URL 或 `miwu://recipe` 链接，自动识别端点、协议与模型；
   - **本机自动发现**：一键导入本机已登录的 Agent（Claude Code、Codex、Grok CLI、Kimi CLI、OpenCode、ZCode）或本地推理服务（Ollama / LM Studio 等）；
   - **预设画廊 / 自定义端点**：从 30+ 预设中选择，或填写自定义 Base URL、API Key、协议和模型列表。
3. 核对端点地址、协议和启用模型后保存。需要真实测试时再手动触发连通性测试（真实推理测试可能产生费用）。
4. 命令行环境也可直接使用 `miwu scan`、`miwu scan --credentials`、`miwu add` 或 `miwu import-curl` 快速接入。

详细步骤、协议表、多 Key 凭据池和用量读取见 [接入供应商](provider/)。

## 接入 Agent 配置

在 **工作台 → 配置** 的五列关系图中，点击左侧 Agents 列的新增按钮（或点击已有的 `Claude Code` / `Codex` 卡片）即可管理 Agent 档案，支持 **Claude Code、Codex、Antigravity、Grok CLI、Kimi CLI、Kilo CLI、OpenCode、Pi、ZCode、WorkBuddy、Claude Design** 共 11 个 Agent。

通用流程：

1. 选择目标 Agent，填写名称，选择 **生效范围**（试用阶段建议优先使用 **miwu 隔离**，确认稳定后再考虑 **全局默认**）与 **入口模式**（CLI / App）。
2. 为 Agent 绑定默认模型（可在画布中直接拖拽连线，或在右侧 **模型库** / **Agent 检查器** 中选择）。
3. 点击顶部标题栏的 **启动服务** 启动本地网关（默认 `http://127.0.0.1:3456`）。
4. 从卡片直接启动 App 或复制 CLI 启动命令（桌面版使用 `miwu-app <配置名>`，CLI 使用 `miwu <配置名>`）。

完整步骤与各 Agent 差异见 [接入 Agent 配置](agent-profile/)。

## 日志与观测

新配置默认**关闭**请求日志与会话分析，且请求正文采集默认为 **仅记录元数据**。

1. 在左侧进入 **工作台 → 诊断**，在 **请求** 与 **会话** 两个标签页中分别按需点击开启，或按 `⌘,` / `Ctrl+,` 打开 **设置 → 日志** 进行配置。
2. 用刚接入的 Agent 发送一条实际消息。
3. 返回 **诊断 → 请求** 核对请求模型、最终命中的供应商与模型、状态码、耗时、Token 和流式指标；在 **诊断 → 会话** 查看调用链路与会话轨迹。

验证步骤见 [开启日志与观测](observability/)；详细选项见 [诊断与观测](../configuration/observability/)。
