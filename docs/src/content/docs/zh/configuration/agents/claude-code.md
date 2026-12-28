---
title: Claude Code 接入与配置
pageTitle: Claude Code
eyebrow: 详细配置
lead: "把 Claude Code（CLI 与 App）接入 miwu，让每一次请求都经过你配置的供应商、路由与 Fusion 模型。"
---

## 适用场景

Claude Code 是 Anthropic 的编码 Agent。miwu 同时支持它的两种形态：

- **Claude Code CLI**：终端 Agent。
- **Claude App**：桌面应用。

当你想让 Claude Code 走非 Anthropic 供应商、固定某个模型、运行多个独立的 Claude Code 实例，或挂载 IM 机器人时，使用本页。

> 第一次使用 miwu？请先接入供应商和模型，再回到本页。参见[接入供应商](/guides/provider/)与 [Agent 配置总览](/configuration/profiles/)。

## 前置条件

1. miwu Desktop 正在运行，且已配置至少一个供应商与模型。
2. 本机已安装并登录 Claude Code，或准备从 miwu 打开。
3. 进入左侧 **工作台 → 配置**，在 **Agents** 列点击新增按钮（或点击已有档案卡片）。

## 创建配置

1. 在 **工作台 → 配置** 的 **Agents** 列点击新增按钮，选择 **Claude Code**。
2. 填写 **配置名称**（例如 `Claude Code - Work`）。
3. 选择 **生效范围** 与 **入口模式**。
4. 选择 **模型**（留空则保留 Claude Code 默认模型）。
5. 按需填写各档位模型和高级设置。
6. 若入口模式包含 App 且需要使用 AgentClaw，绑定一个 **机器人**。
7. **保存**，然后从 miwu 打开 Claude Code（终端按钮打开 CLI，播放按钮打开 App）。

## 配置项详解

| 字段 | 如何配置 | 效果 |
| --- | --- | --- |
| Agent | 选择 **Claude Code** | 在 miwu 中创建 Claude Code 启动入口。 |
| 配置名称 | 自由文本，例如 `Claude Code - Work` | 在 miwu 中标识该配置。桌面端命令使用 `miwu-app "<名称>"`，CLI 命令使用 `miwu "<名称>"`。 |
| 启用 | 开关 | 关闭的配置不会被应用，也不会出现在启动入口。 |
| 生效范围 | `仅从 miwu 打开时生效` / `系统默认` | 仅影响从 miwu 打开的 Claude Code，或作为系统默认 Claude Code 配置。同一 Agent 只允许一个启用的系统默认配置。 |
| 入口模式 | `CLI 与 APP` / `仅 CLI` / `仅 App` | “CLI 与 APP”同时提供终端命令和 App 按钮；“仅 CLI”只生成命令；“仅 App”只提供 App 入口。 |
| 模型 | 供应商模型或 Fusion 模型，例如 `Moonshot/kimi-k3` | 当前配置的默认模型。留空则保留 Claude Code 自身默认模型。 |
| Fable 模型 | 可选 | 覆盖 Fable 档位使用的模型。 |
| Opus 模型 | 可选 | 覆盖 Opus 档位使用的模型。 |
| Sonnet 模型 | 可选 | 覆盖 Sonnet 档位使用的模型。 |
| Haiku 模型 | 可选 | 覆盖小型快速档位使用的模型。 |
| 设置文件 | 路径 | 用于系统默认 Claude Code 配置。 |
| 环境变量 | 键值对 | 可选高级设置；普通使用保持为空。 |
| 机器人 | 选择已保存的机器人（仅 App 入口） | 把一个 AgentClaw IM 机器人绑定到 Claude App 入口；CLI 暂不转发机器人消息。 |

### 设置、环境变量和子代理

打开配置的 **高级 → 编辑 Claude 设置**。可以按键名或说明搜索，也可以筛选已配置的项。点击 **保存** 一次应用各标签页的修改，**取消** 会放弃本次编辑。

- **设置** 对应档案中的 `claudeSettings`。例如，选择 `permissions.defaultMode` 会生成嵌套对象。清除一个开关会恢复继承，选择 `false` 会明确关闭该项。这里不修改 `~/.claude.json` 中的个人偏好。详见 [Claude Code 设置参考](https://code.claude.com/docs/zh-CN/settings-reference)。
- **环境变量** 对应 `env`，值按字符串保存。目录会标出由管理员、运行时或网关控制的项。自定义变量可以在高级页的键值列表中添加。详见 [环境变量参考](https://code.claude.com/docs/zh-CN/env-vars)。
- **子代理** 对应 `claudeAgents`，仅在通过 miwu 启动 Claude Code CLI 时生效。填写以名称为键的 JSON 对象，每个子代理须有 `description` 和 `prompt`。miwu 会通过 `--agents` 传入定义，手动提供的 `--agents` 优先。定义会出现在进程参数中，请勿填入密钥。详见 [子代理文档](https://code.claude.com/docs/zh-CN/sub-agents)。

以下是档案片段。在子代理标签页中只需粘贴 `claudeAgents` 的值。

```json
{
  "claudeSettings": { "permissions": { "defaultMode": "plan" } },
  "env": { "CLAUDE_CODE_SUBAGENT_EFFORT": "high" },
  "claudeAgents": {
    "reviewer": {
      "description": "检查代码改动",
      "prompt": "阅读改动并指出可能的回归，附上文件路径。",
      "tools": ["Read", "Grep"],
      "model": "inherit"
    }
  }
}
```

### 模型档位

Claude Code 会为不同档位选择模型。**模型** 字段设置默认值，**Fable / Opus / Sonnet / Haiku 模型** 字段则可单独覆盖某个档位——例如让 Opus 走更强的供应商模型，而 Haiku 走更便宜的模型。某个档位留空则由 Claude Code 自行决定。

### CLI 与 App 的模型列表

| 入口 | 模型列表来源 | 说明 |
| --- | --- | --- |
| Claude Code CLI | miwu 网关模型发现 | 在 CLI 中使用 `/model` 查看并切换 miwu 暴露的模型，包括 Fusion 模型。 |
| Claude App | miwu 模型列表 | 从 miwu 打开 Claude App 后使用当前配置的模型列表。 |

## 打开与使用

- **CLI**：点击桌面端配置卡片上的终端按钮，运行复制出的命令：
  ```text
  miwu-app "Claude Code - Work"
  ```
  CLI请执行：
  ```text
  miwu "Claude Code - Work"
  ```
  进入 Claude Code 后用 `/model` 查看并切换 miwu 暴露的模型。
- **App**：点击播放按钮，用当前配置打开 Claude App。再次打开同一配置会激活已有窗口。

## 多实例

需要不同模型、范围或机器人时，创建多个 Claude Code 配置即可。

## AgentClaw（机器人）

绑定机器人并从 miwu 打开 Claude App 后，Claude App 可以把会话接入所选 IM 通道。完整 IM 设置见 [AgentClaw](/agentclaw/)。

## 验证

1. 从 miwu 打开 Claude Code。
2. 发送一条消息，确认能正常回复。
3. 在 **工作台 → 诊断 → 请求** 开启请求日志，并确认请求经过了 miwu 网关（以及使用了哪个供应商/模型）。
4. 在 CLI 中运行 `/model`，确认 miwu 暴露的模型出现。

## 常见问题

- **请求没有走到 miwu**：确认配置已 **启用**，且你是从 miwu 打开 Claude Code（而非从系统直接打开）。除非范围是 **系统默认**，否则直接打开的 Claude Code 不受影响。
- **`/model` 看不到 miwu 模型**：确认已配置供应商与模型。
- **Claude App 没有应用配置**：Claude App 已在运行——从 miwu 重新打开，或按提示重启。
- **模型档位未生效**：档位只改变 Claude Code 某个内部档位使用哪个供应商模型；取值必须是 miwu 能提供的有效 `供应商/模型` 或 Fusion 模型。

## 网关模型元数据与 safeguards

已知模型上下文限制时，模型发现接口会在模型顶层提供 `context_window`、`max_context_window` 和 `max_input_tokens`。本地模型应显式配置上下文限制。具体 Claude Code 版本是否据此触发自动压缩取决于客户端；提供元数据本身不会改变客户端的压缩策略。

对原生 Anthropic Messages 供应商，miwu 保留请求中的 `safeguards` 及配套的 `anthropic-beta` 请求头、JSON/SSE 中的 `safeguard_results` 和 tool-use ID。服务端分类器是否可用、是否符合计费优惠条件由上游供应商和账号决定。参见 Anthropic 的[网关协议](https://code.claude.com/docs/en/llm-gateway-protocol)与[自动模式分类器计费说明](https://code.claude.com/docs/en/auto-mode-classifier-billing)。miwu 不会伪造资格或分类器结果。

当 miwu 将 Messages 请求转换为不支持 `safeguards` 的协议时，会忽略该字段并继续转发。即使请求返回 200，也不会执行该字段指定的审核。需要服务端审核时，请选择原生 Anthropic Messages 路线。

原生 Anthropic 虚拟模型会在 JSON、缓冲 SSE 和即时 SSE 中保留未知请求字段、服务端判定结果及原始 tool-use ID。如果虚拟模型包含网关内部执行的工具，miwu 会在请求上游或执行工具前明确拒绝 `safeguards` 请求。miwu 只转发上游判定，不会为不支持此协议的供应商生成判定结果。免计费资格仍取决于上游平台和账号的开放情况。
