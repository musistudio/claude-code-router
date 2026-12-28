---
title: 接入供应商
pageTitle: 接入供应商
eyebrow: 快速开始
lead: 在配置工作台通过智能粘贴、本机自动发现、内置预设或自定义端点接入上游模型服务，并按需配置协议、凭据池与用量查询。
---

## 添加供应商

在左侧进入 **工作台 → 配置**，点击 Providers 列的新增按钮（或按 `⌘K` / `Ctrl+K` 选择添加供应商）打开快速接入面板，可任选以下方式：

### 方式一：智能粘贴（推荐）

在顶部统一输入框中直接粘贴以下任意内容，miwu 会自动解析并生成供应商草稿：

- **单个 API Key**：自动匹配已知官方供应商的密钥格式并填充预设端点；
- **cURL 命令**：解析 URL、`Authorization` / `x-api-key` / `x-goog-api-key` / `?key=` 凭据、自定义请求头、模型 ID 及非标准 body 字段；
- **JSON 配置或 `.env` 环境变量**：自动识别 `api_base_url` / `baseUrl` / `api_key` / `models` 等常见键；
- **服务端点 URL**：按路径后缀（`/chat/completions`、`/responses`、`/messages`、`:generateContent`）推断协议；
- **分享链接**：支持无密钥的 `miwu://recipe?payload=...` 供应商方案链接。

> 粘贴生成草稿后，请先核对目标地址与协议，再手动触发刷新模型或连通性测试。切换预设时请重新检查密钥与自定义请求头。

### 方式二：本机自动发现

快速接入面板会自动扫描本机可复用来源，供一键导入：

- **本机 Agent 登录态**：已登录的 Claude Code、Codex、Grok CLI、Kimi CLI、OpenCode / OpenCode Go、ZCode；
- **本地推理服务**：Ollama（`127.0.0.1:11434`）、LM Studio（`127.0.0.1:1234`）、vLLM（`8000`）、llama.cpp（`8080`）、MLX（`8081`）、SGLang（`30000`）；
- **环境变量与外部工具凭据**（桌面端与 CLI 可用）：Shell 配置、`.env`、Continue 与 Aider 中的已知 API Key。

> Web 管理端扫描的是**网关所在主机**上的服务。

### 方式三：预设画廊或自定义端点

1. 在预设画廊按分类（全部 / 国际 / 国内 / 聚合）选择 30+ 内置预设（如 OpenAI、Anthropic、Gemini、OpenRouter、DeepSeek、Moonshot、Kimi Coding、智谱 / Z.AI、MiniMax、Mistral、百炼、SiliconFlow、小米 MiMo 等），或选择自定义端点。
2. 填写 **名称**、**API 地址** 与 **API Key**（OpenRouter 还支持一键 PKCE OAuth 登录）。
3. 点击拉取模型列表或批量输入模型 ID，勾选要启用的模型。

## 命令行快速接入

在终端中也可以直接扫描或添加供应商：

```sh
# 扫描本机推理服务（加上 --import 批量导入）
miwu scan

# 扫描环境变量与外部工具凭据（仅输出掩码，加上 --import 才写入）
miwu scan --credentials

# 通过标准输入安全传入 API Key 并绑定到指定 Agent
printf '%s' "$MODEL_API_KEY" | miwu add \
  --url https://relay.example.org/v1 \
  --name Work \
  --model gpt-5.2 \
  --protocol openai_responses \
  --for codex \
  --stdin

# 从 cURL 命令直接导入
miwu import-curl 'curl https://api.openai.com/v1/chat/completions -H "Authorization: Bearer sk-..." -d "{\"model\":\"gpt-4o\"}"'
```

## 协议

协议决定 miwu 与上游服务通信的接口格式：

| 协议 | 配置标识 | 适用场景 |
| --- | --- | --- |
| OpenAI Chat | `openai_chat_completions` | 绝大多数 OpenAI 兼容服务与本地服务 |
| OpenAI Responses | `openai_responses` | 支持 Responses API（含 WebSocket `WS /v1/responses`）的服务 |
| Anthropic Messages | `anthropic_messages` | Anthropic 官方或兼容 Messages API 的服务 |
| Gemini 生成 | `gemini_generate_content` | Gemini 官方或兼容 GenerateContent 的服务 |
| Gemini Interactions | `gemini_interactions` | 支持 Gemini Interactions API 的服务 |

可在供应商的 **高级** 标签设置默认协议，或在单个模型的 **模型检查器** 中为特定模型单独覆盖协议与兼容性开关（如 `defer_loading`、思考参数透传）。

## 验证连通性与保存

1. 保存供应商后，可在右侧 **供应商检查器 → 连接** 点击测试连接，或在具体模型的 **模型检查器** 中点击 **测试此模型**。
2. 真实连通性测试会向上游发送简短推理请求，可能产生少量费用或计入限额。
3. 请求运行期间，如果请求日志中检测到模型协议或参数错误，画布上会直接显示诊断徽标，点开 **模型检查器** 即可查看修复建议。

## 多 Key 凭据池与用量读取

- **API Key 池**：在 **供应商检查器 → 连接** 中切换到多 Key 凭据池，添加多条上游 Key，并为每条 Key 设置优先级、权重及速率限额（`rpm` / `tpm` 等）。命中 `401` / `403` / `429` / `5xx` 时 miwu 会自动冷却该凭据 60 秒并切换到池内其他可用 Key。
- **用量与余额读取**：在 **供应商检查器 → 用量** 开启 **获取用量**，按上游能力选择 **标准用量接口**、**HTTP JSON 请求**（支持测试并点击响应树映射 JSONPath 字段）、**浏览器请求**（复用桌面端内置浏览器登录态）或 **原始连接器 JSON**。配置完成后，余额和配额会同步展示在 **概览** 与 **托盘** 中。

更多高级字段、模型元数据与安全停用/替换流程见 [供应商与连线配置](../../configuration/providers/)。

## 相关页面

- [安装并启动 miwu](../install/)
- [接入 Agent 配置](../agent-profile/)
- [供应商与连线配置](../../configuration/providers/)
- [智能路由](../../routing/)
- [一键导入供应商](../../provider-import/)
