---
title: 配置方案（Recipes）
pageTitle: 配置方案
eyebrow: 详细配置
lead: 通过声明式 JSON 配置方案或无密钥 `miwu://recipe` 链接复用和分享供应商、路由规则、Fusion 虚拟模型与 Agent 档案，支持参数绑定、差异预览、模拟验证与一键撤销。
---

## 在工作台中使用配置方案

在左侧进入 **工作台 → 配置**，点击顶部操作栏的 **配置方案（Recipes）** 打开方案库：

- **分类浏览**：按 **供应商（Providers）**、**路由（Routing）**、**虚拟模型（Virtual models）** 与 **档案（Profiles）** 四个分类浏览内置目录（含 `coding`、`long-context`、`backup`、`review`、`codex-local`、`openai` 等方案）。
- **导入与导出**：支持打开本地 JSON 文件（上限 `512 KiB`）、直接粘贴 JSON 或 `miwu://recipe` 链接，也可以从本机现有供应商、路由、虚拟模型或档案一键导出为无密钥 JSON。
- **参数绑定与预览**：为方案声明的 `inputs`（`model` 或 `tool` 类型）绑定本机已有模型或 MCP 工具，点击 **预览变更** 查看精确变更项、风险提示、全局回退变更以及解析后的完整规格（路由类方案内嵌 **路由预演** 面板）。
- **确认应用与撤销**：确认后使用预览生成的 `token` 写入配置；应用后可在方案库点击 **撤销上次应用** 恢复到应用前的检查点。

## 能力与安全边界

配置方案使用严格的 Draft-07 JSON Schema（`additionalProperties: false`），所有凭据、鉴权、路由执行、重试与持久化均由 miwu 宿主统一接管：

| 方案类型（`kind`） | 可声明内容 | 使用前需核对的事项 |
| --- | --- | --- |
| `provider` | 公开 HTTPS 端点、协议、模型列表、定价、能力、有限参数及用量映射 | 端点地址、账号查询同源路径与供应商身份；导入后在本机填写凭据 |
| `routing` | 条件规则、模型前缀规则、受限请求体改写、规则级或全局回退 | 规则顺序、费用与备用模型；显式声明全局回退时会替换原策略 |
| `virtual-model` | Fusion 别名、基础模型、系统指令、内置或内部工具与执行模式 | 完整指令与内部工具列表（内部工具需 `tool_loop`，可能产生外部副作用） |
| `profile` | 组合供应商、虚拟模型、档案路由与允许模型集合 | 仅创建 **miwu 隔离** 档案，不会修改客户端全局默认配置 |

- **严格禁止的能力**：方案**无法**添加本地路由脚本（`rule.type` 仅允许 `condition` 与 `model-prefix`）、系统进程、环境变量、插件、MCP Server 定义、任意鉴权请求头（`extraHeaders` 仅限 `X-Team`、`HTTP-Referer`、`X-Title`、`anthropic-version`）或任意请求体改写（`rewrite.key` 限于模型与推理采样参数）。
- **账号查询限制**：仅允许 `standard`、`http-json`（仅 `GET` 且必须与供应商同源）和 `local-estimate`。
- **占位符规则**：`inputs` 只能在目标模型、基础模型、备用模型、档案模型、模型改写值和内部工具名等引用槽位使用完整占位符（例如 `${primary}`），不允许在 URL 或指令中做字符串插值。

## 使用 CLI 管理方案

所有命令成功时向标准输出打印 JSON，`<file>` 支持 `-` 从标准输入读取：

```sh
# 查看本机可用模型与当前撤销 token
miwu capabilities

# 导出方案 JSON Schema
miwu schema

# 列出内置与自定义目录中的方案
miwu recipe catalog

# 查看、校验与预览方案（config diff 与 recipe preview 等价）
miwu recipe inspect examples/recipes/coding.json
miwu recipe validate examples/recipes/codex-review.json --bind primary=OpenAI/gpt-5.2
miwu recipe preview examples/recipes/coding.json --bind primary=OpenAI/gpt-5.2
miwu config diff examples/recipes/coding.json --bind primary=OpenAI/gpt-5.2

# 应用前使用样例请求本地解释路由命中
echo '{"model":"coding-demo","messages":[]}' | miwu routing explain - \
  --recipe examples/recipes/coding.json --bind primary=OpenAI/gpt-5.2

# 使用预览返回的 token 应用方案
miwu recipe apply examples/recipes/coding.json --bind primary=OpenAI/gpt-5.2 --token PREVIEW_TOKEN

# 导出本机配置为可分享方案（自动剔除密钥）
miwu recipe export routing coding-alias > coding-export.json

# 使用 capabilities.undo 撤销最近一次方案应用
miwu config rollback --token UNDO_REVISION
```

> 仅保留最近一次方案应用的撤销检查点。调整概览和托盘布局、主题或网关密钥不会影响该检查点，其他配置变更会使其失效。撤销只恢复配置，不撤回已发出的上游请求、费用或工具副作用。直接使用 CLI 修改或撤销后，正在运行的独立网关需重启以加载新配置。

## 发布与自定义目录

- **无密钥分享链接**：在 **供应商检查器** 或 **模型检查器** 点击分享图标可复制 `miwu://recipe?payload=...` 链接，miwu 会自动拒绝包含 `sk-`、`Bearer `、`api_key` 等疑似密钥的载荷；分享前仍建议复核说明、模型名、指令和 URL 路径。
- **自定义远程目录**：启动 miwu 前设置环境变量 `MIWU_RECIPE_CATALOG_URL` 指向公开 HTTPS 的 JSON 数组（最多 `128` 项、体积上限 `128 KiB`）。遇到重复 ID、格式无效或网络错误时自动回退到内置目录，目录内容永远不会自动应用。
