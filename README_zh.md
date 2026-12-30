<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/miwu/logo-white.svg" />
    <img src="brand/miwu/logo.svg" width="252" alt="miwu" />
  </picture>
</h1>

### 在一个地方，管理你所有的 Agent 与 Provider

让 Claude Code、Codex、Antigravity、Grok CLI、Kimi CLI、Kilo Code、OpenCode、Pi、ZCode、WorkBuddy、Claude Design、100+ 目录客户端和兼容 API 客户端连接你选择的供应商，在一个应用里完成路由、降级、增强、同步与观测。

<p>
  <a href="https://github.com/musistudio/miwu/releases/latest"><img alt="下载桌面端" src="https://img.shields.io/badge/%E7%AB%8B%E5%8D%B3%E4%B8%8B%E8%BD%BD-%E6%A1%8C%E9%9D%A2%E5%AE%A2%E6%88%B7%E7%AB%AF-2563EB?style=for-the-badge&logo=github&logoColor=white" /></a>
  <a href="#快速开始"><img alt="快速开始" src="https://img.shields.io/badge/%E7%AB%8B%E5%8D%B3%E4%BD%BF%E7%94%A8-%E5%BF%AB%E9%80%9F%E5%BC%80%E5%A7%8B-16A34A?style=for-the-badge&logo=rocket&logoColor=white" /></a>
  <a href="https://miwudesk.top/"><img alt="查看文档" src="https://img.shields.io/badge/%E6%B7%B1%E5%85%A5%E4%BA%86%E8%A7%A3-%E5%AE%8C%E6%95%B4%E6%96%87%E6%A1%A3-0F172A?style=for-the-badge&logo=readthedocs&logoColor=white" /></a>
</p>

<p>
  <a href="README.md"><img alt="English README" src="https://img.shields.io/badge/%F0%9F%87%AC%F0%9F%87%A7-English-000aff?style=flat" /></a>
  <a href="https://discord.gg/rdftVMaUcS"><img alt="Discord" src="https://img.shields.io/badge/Discord-%235865F2.svg?&logo=discord&logoColor=white" /></a>
  <a href="https://x.com/musistudio2026"><img alt="X" src="https://img.shields.io/badge/X-@musistudio2026-000000?logo=x&logoColor=white" /></a>
  <a href="https://github.com/musistudio/miwu/blob/main/LICENSE"><img alt="License" src="https://img.shields.io/github/license/musistudio/miwu" /></a>
</p>

<br />

<img src="blog/images/miwu.png" width="820" alt="miwu 桌面端控制台" />

</div>

## 为什么使用 miwu？

**miwu**（v4.0.0，原 Claude Code Router / CCR）是面向编程 Agent 的本地模型网关与控制平面，由 **RestAI 原生 Rust 网关内核（`miwu-restai`）** 与 **Node.js 管理平面（内置 `node:sqlite`）** 组成。它为各类 CLI 与桌面 Agent 提供**一个稳定的本地入口**，让你在一个地方统一管理供应商、模型、账号、路由规则、工具与诊断观测。

你可以使用 miwu：

- **统一管理所有 Agent 与供应商**，不再为每个客户端单独维护一套模型配置。
- **可视化编排并安全验证路由**，在五列关系图（`Agents → Routes → Providers → Models → Tools`）上拖拽连线，支持 **路由预演**、**配置方案（Recipes）** 与 **撤销上次编辑**。
- **保障请求持续可用**，内置重试、多 Key 凭据池、有序 Fallback 以及按额度自动切换账号。
- **为任意模型扩展能力**，支持 Fusion 视觉、联网搜索、生图/生视频、直连或按需发现的 MCP 工具，以及权限隔离的扩展应用。
- **跨设备同步与安全共享**，通过 **miwu Cloud** 接入托管云模型、使用 AES-256-GCM 端到端加密同步配置，并通过个人设备组网加密共享本机模型。
- **清晰观测运行状态**，提供可自定义布局的概览仪表盘、macOS 托盘实时监控、账户余额卡片以及按需开启的请求与会话链路追踪。

miwu 支持 OpenAI Chat / Responses、Anthropic Messages、Gemini Generate Content / Interactions、OpenRouter、DeepSeek、SiliconFlow、Moonshot、Kimi Code、Mistral、Z.AI、百炼、30+ 内置预设以及自定义兼容供应商。

<details open>
<summary><strong>支持的 Agent（11 个深度适配 + 100+ 内置目录客户端）</strong></summary>

<div align="center">

<table width="100%">
  <tr>
    <td align="center" width="20%">
      <a href="https://github.com/anthropics/claude-code">
        <img src="/packages/ui/src/assets/agent-logos/claude-code.png" width="44" height="44" alt="Claude Code 图标" />
        <br />
        <strong>Claude Code (CLI & APP)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://github.com/openai/codex">
        <img src="/packages/ui/src/assets/agent-logos/codex.png" width="44" height="44" alt="Codex 图标" />
        <br />
        <strong>Codex (CLI & APP)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://github.com/xai-org/grok-build">
        <img src="/packages/ui/src/assets/agent-logos/grok.ico" width="44" height="44" alt="Grok CLI 图标" />
        <br />
        <strong>Grok CLI (CLI)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://github.com/MoonshotAI/kimi-cli">
        <img src="/docs/public/provider-icons/moonshot.ico" width="44" height="44" alt="Kimi CLI 图标" />
        <br />
        <strong>Kimi CLI (CLI)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://kilo.ai/">
        <img src="/packages/ui/src/assets/agent-logos/kilo.svg" width="44" height="44" alt="Kilo Code 图标" />
        <br />
        <strong>Kilo Code (CLI)</strong>
      </a>
    </td>
  </tr>
  <tr>
    <td align="center" width="20%">
      <a href="https://github.com/anomalyco/opencode">
        <img src="/packages/ui/src/assets/agent-logos/opencode.ico" width="44" height="44" alt="OpenCode 图标" />
        <br />
        <strong>OpenCode (CLI & APP)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://github.com/earendil-works/pi">
        <img src="/packages/ui/src/assets/agent-logos/pi.svg" width="44" height="44" alt="Pi 图标" />
        <br />
        <strong>Pi (CLI)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://zcode.z.ai/cn">
        <img src="/packages/ui/src/assets/agent-logos/zcode.png" width="44" height="44" alt="ZCode 图标" />
        <br />
        <strong>ZCode (APP)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://www.anthropic.com/news/claude-design-anthropic-labs">
        <img src="/packages/ui/src/assets/agent-logos/claude-code.png" width="44" height="44" alt="Claude Design 图标" />
        <br />
        <strong>Claude Design (APP)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://www.workbuddy.ai/">
        <img src="/packages/ui/src/assets/agent-logos/workbuddy.png" width="44" height="44" alt="WorkBuddy 图标" />
        <br />
        <strong>WorkBuddy (APP)</strong>
      </a>
    </td>
  </tr>
  <tr>
    <td align="center" width="20%">
      <a href="https://miwudesk.top/configuration/agents/antigravity/">
        <img src="/packages/ui/src/assets/agent-logos/antigravity.png" width="44" height="44" alt="Antigravity 图标" />
        <br />
        <strong>Antigravity (CLI & APP)</strong>
      </a>
    </td>
  </tr>
</table>

<sub>同时内置 100+ 目录客户端（Claude Desktop、Gemini CLI、Qwen Code、Copilot CLI、Cline、Goose、Crush、OpenClaw、Cursor Private Inference、Zed、Cherry Studio 等），可运行 <code>miwu agent types</code> 或在快速接入中搜索。</sub>

</div>

</details>

## v4.0.0 新特性

- **全新 miwu 品牌与 RestAI 原生网关**：由 CCR 全面升级为 **miwu**（`@musistudio/miwu`、`miwu` / `miwu-app`、`miwu://`），采用原生 Rust RestAI 网关内核（`miwu-restai`）与内置 `node:sqlite`。
- **五列可视化工作台与配置方案（Recipes）**：在 `Agents → Routes → Providers → Models → Tools` 画布上拖拽连线，支持智能粘贴（API Key / cURL / JSON / `.env` / URL / `miwu://recipe`）与本机自动发现（含 `cc-switch`、`magpie` 导入）、**路由预演**、可分享的声明式 **Recipes** 以及 **撤销上次编辑**。
- **100+ Agent 目录与账号自动切换**：除 11 个深度集成 Agent 外新增 100+ 目录客户端，支持 **miwu 隔离** / **全局默认** 范围，并为 Claude Code 与 Codex 提供 **直连账号、账号文件夹与按额度自动切换**。
- **可自定义概览与托盘**：四列可拖拽缩放的概览仪表盘（请求热区、模型构成、延迟/成本散点、路由流向桑基图与实时余额卡片）以及可定制的 macOS 托盘。
- **AI 友好的管理 CLI**：桌面端内置 `miwu-app`、npm 提供 `miwu`，支持结构化 `help --json`、`help desktop --json`、`config`、`overview`、`balance`、`account`、`recipe`、`plugin` 与 `rpc` 命令。
- **miwu Cloud**：支持托管云端模型、AES-256-GCM 端到端加密配置同步，以及通过 **个人设备组网** 端到端加密共享本机 RestAI 模型。

> **从 CCR（v3.x）升级？** 升级前请先备份原配置目录。miwu v4.0.0 默认使用 `~/.miwu`（Windows 为 `%APPDATA%\miwu`），不会改动旧目录；环境变量统一切换为 `MIWU_` 前缀（如 `MIWU_WEB_AUTH_TOKEN`、`MIWU_CLOUD_URL`），请同步更新启动脚本和 Docker 卷挂载。

## 快速开始

### 桌面端（推荐）

1. <details open>
   <summary><strong>下载 miwu，选择 macOS、Windows 或 Linux 版本并启动应用。</strong></summary>

   <div align="center">

   <table width="100%">
     <tr>
       <td align="center" width="330">
         <a href="https://github.com/musistudio/miwu/releases/latest">
           <img src="/docs/public/platform-icons/windows.png" width="44" height="44" alt="Windows 图标" />
           <br />
           <strong>Windows</strong>
         </a>
       </td>
       <td align="center" width="330">
         <a href="https://github.com/musistudio/miwu/releases/latest">
           <img src="/docs/public/platform-icons/linux.png" width="44" height="44" alt="Linux 图标" />
           <br />
           <strong>Linux</strong>
         </a>
       </td>
       <td align="center" width="330">
         <a href="https://github.com/musistudio/miwu/releases/latest">
           <img src="/docs/public/platform-icons/macos.png" width="44" height="44" alt="macOS 图标" />
           <br />
           <strong>macOS (Apple Silicon)</strong>
         </a>
       </td>
       <td align="center" width="330">
         <a href="https://github.com/musistudio/miwu/releases/latest">
           <img src="/docs/public/platform-icons/macos.png" width="44" height="44" alt="macOS 图标" />
           <br />
           <strong>macOS (Intel)</strong>
         </a>
       </td>
     </tr>
   </table>

   </div>

   </details>

2. **接入供应商**：启动后默认进入 **工作台 → 配置**（内置 `Claude Code` 与 `Codex` 档案）。点击 **Providers** 列新增按钮，通过 30+ 预设、本机自动发现或智能粘贴（API Key / cURL / JSON / `.env` / URL / `miwu://recipe`）快速接入。
3. **绑定 Agent**：点击 **Agents** 列中的档案打开 **Agent 检查器**（或在五列关系图上直接拖拽连线），选择模型并指定 **miwu 隔离**（推荐）或 **全局默认** 范围；应用全局默认前可先核对目标文件预览。
4. **启动并验证**：点击顶部标题栏居中的 **启动服务**（默认网关地址 `http://127.0.0.1:3456`）。在 **工作台 → 诊断 → 请求** 按需开启请求日志（同时驱动 **会话** 分析）以查看最终路由、状态、Token 与耗时，或使用 **路由预演**（`miwu routing explain`）本地模拟命中规则。

### npm CLI

需要 **Node.js 22.16+（22.x）或 24+**（内置 `node:sqlite`），无需 Electron 即可启动原生 RestAI 网关与浏览器管理界面：

```sh
npm install -g @musistudio/miwu@latest
miwu ui
```

- 浏览器管理界面默认运行在 `http://127.0.0.1:3458`，模型网关默认运行在 `http://127.0.0.1:3456`。
- 桌面端内置对应的 `miwu-app` CLI（复用内嵌运行时，无需另装 Node.js）并处理 `miwu://` 深链。
- 完整命令见 [packages/cli/README_zh.md](packages/cli/README_zh.md) 与 [CLI 命令参考](https://miwudesk.top/guides/cli/)。

### Docker

直接使用已发布的多架构镜像（`amd64` / `arm64`）与持久化 `miwu-data` 数据卷：

```sh
docker compose -f docker-compose.release.yml up -d
docker compose -f docker-compose.release.yml logs -f miwu
```

或从源码构建并启动：

```sh
npm run docker:compose:up
```

Docker 默认通过 Nginx 在 `http://127.0.0.1:3458` 统一提供管理界面与模型网关路由。远程部署前请阅读 [docker/README.md](docker/README.md) 与 [Docker 部署指南](https://miwudesk.top/guides/docker/)。

## 让 AI 管理 miwu

桌面端与 CLI 提供面向 AI 助手的结构化管理接口：

1. 在桌面端打开 **设置 → 通用 → 让 AI 使用 miwu**，点击 **复制提示词** 并交给可访问本机终端的 AI 助手。
2. 按需发现命令与字段结构：

```sh
miwu-app help --json
miwu-app help desktop --json
miwu-app provider list
miwu-app agent add codex --name Review --model lab/model --dry-run
```

使用 npm CLI 时将 `miwu-app` 替换为 `miwu`。管理输出默认脱敏凭据，并支持 `--dry-run`、`--confirm` 与 `--revision` 并发保护。

## miwu Cloud

点击桌面端侧边栏左下角头像（或在终端使用 `miwu cloud`）即可打开 **miwu Cloud**。正式构建默认连接 `https://usemiwu.dev`；自建部署可设置 `MIWU_CLOUD_URL` 或运行 `miwu cloud server https://your-host.example`。

```sh
miwu cloud login               # 支持 GitHub、Google、--admin、SSH --device 及 2FA
miwu cloud status              # 查看账号、钱包/组织计费与 Stripe 充值限额
miwu cloud models              # 浏览托管云端模型，并通过 `miwu cloud connect` 接入
miwu cloud sync                # 基于 AES-256-GCM 的跨设备端到端加密配置同步
miwu cloud network start my-provider/my-model  # 通过加密隧道共享本机 RestAI 模型
```

- **托管云端模型与充值**：支持 GitHub / Google 登录、Stripe 充值（`miwu cloud topup`），一键将 `miwu-cloud` 模型接入任意 Agent 档案。
- **端到端加密同步**：使用本地生成的同步密钥加密供应商、凭据、路由、首选供应商、超时与虚拟模型（同步密钥永不上传），下载前自动创建本机加密备份。
- **个人设备组网**：通过端到端加密隧道跨设备共享本机直连 RestAI 模型，支持 `mw2.…` 发布者公钥固定与逐设备显式授权（`miwu cloud network allow`）。

完整的安全模型、设备管理与命令说明见 [miwu Cloud 文档](https://miwudesk.top/configuration/cloud/)。

## 工作方式

```text
Claude Code · Codex · Antigravity · Grok · Kimi · Kilo · OpenCode · Pi · ZCode · WorkBuddy · 100+ 目录客户端
                                         │
                                         ▼
                                    miwu :3456
              RestAI 内核 · 配置档案 · 路由 · 账号 · 工具 · 观测
                                         │
                                         ▼
                  上游供应商 · miwu Cloud · 个人设备组网
```

## 核心能力

| 能力领域 | 功能亮点 |
| --- | --- |
| **Agent** | 11 个深度适配客户端（Claude Code、Codex、Antigravity、Grok CLI、Kimi CLI、Kilo Code、OpenCode、Pi、ZCode、WorkBuddy、Claude Design）及 100+ 内置目录客户端；`miwu` 隔离与全局范围；CLI / App 启动；多开工作流 |
| **供应商与账号** | 30+ 内置预设与自定义端点；智能粘贴与本机发现（`Ollama`、`LM Studio`、`vLLM`、`cc-switch`、`magpie`）；协议探测；多 Key 凭据池；Claude Code 与 Codex 直连账号、账号文件夹及按额度自动切换 |
| **模型与路由** | 五列可视化连线画布；可搜索模型目录；Header / Body 条件规则；Node.js 路由脚本；前缀与请求改写；重试与有序 Fallback；本地 **路由预演**（`miwu routing explain`）与 **撤销上次编辑** |
| **配置方案与自动化** | 可校验、可预览、可撤销的 JSON **配置方案（Recipes）** 与无密钥 `miwu://recipe` 分享链接；面向 AI 助手与脚本的结构化 `miwu` / `miwu-app` CLI |
| **概览与观测** | 四列可自定义概览仪表盘（请求热区、模型构成、延迟/成本散点、路由流向桑基图、实时余额卡片）；可定制 macOS 托盘；按需开启的 **请求** 日志与 **会话** 链路分析 |
| **miwu Cloud** | 托管云端模型与 Stripe 充值；AES-256-GCM 端到端加密跨设备同步；端到端加密的 **个人设备组网** 本机模型共享 |
| **工具与扩展** | Fusion 组合模型（视觉、联网搜索、生图/生视频、自定义 MCP）；直连或按需发现 MCP；`application-v1` 可信应用；wrapper / core gateway 插件与 `miwu plugin init/debug/install` 开发工作流 |
| **访问与额度** | 独立的 miwu 客户端 API Key，支持有效期预设以及本地请求数、Token 与图片限额 |
| **AgentClaw *（可选构建）*** | 使用 `MIWU_FEATURES=agentclaw` 或 `all` 构建时，支持通过微信 iLink、企业微信、Slack、Discord、Telegram、LINE、飞书与钉钉接力本机 Agent |

## 从源码构建

请安装 **Node.js 22.16+（22.x）或 24+**、**Git** 与 **Rust stable**（用于编译 `native/` 下的原生 `miwu-restai` 网关），在仓库根目录执行 `npm ci`：

```sh
# 默认精简构建（不含 AgentClaw、浏览器自动化及内置产品应用）
npm run build:assets

# 包含全部可选特性的完整构建（或设置 MIWU_FEATURES=all）
npm run build:full
```

| 目标 | 命令 | 产物目录 |
| --- | --- | --- |
| macOS 本地 DMG / ZIP | `npm run build:app:mac` | `release-local/` |
| Windows 本地 NSIS 安装包 *（需在 Windows x64 上构建）* | `npm run build:app:win` | `release-local/` |

更多 RestAI 构建说明、`MIWU_FEATURES` 开关与本地开发流程见 [native/README.md](native/README.md) 与 [docs/local-workflow.md](docs/local-workflow.md)。

## 完整文档

完整文档位于 **[miwudesk.top](https://miwudesk.top/)**：

- [安装并启动 miwu](https://miwudesk.top/guides/install/)
- [接入供应商](https://miwudesk.top/guides/provider/)
- [Agent 配置与 11 个专页指南](https://miwudesk.top/configuration/profiles/)
- [概览仪表盘](https://miwudesk.top/configuration/overview/) 与 [智能路由](https://miwudesk.top/routing/)
- [配置方案（Recipes）](https://miwudesk.top/configuration/recipes/) 与 [miwu Cloud](https://miwudesk.top/configuration/cloud/)
- [Fusion](https://miwudesk.top/fusion/)、[MCP 工具](https://miwudesk.top/toolhub/) 与 [扩展](https://miwudesk.top/extensions/)
- [CLI 参考](https://miwudesk.top/guides/cli/) 与 [Docker 部署](https://miwudesk.top/guides/docker/)
- [常见问题排查](https://miwudesk.top/troubleshooting/)

## 支持与赞助

<div align="center">

<p>如果你觉得这个项目有帮助，欢迎赞助项目开发。非常感谢你的支持。</p>

<p>
  <a href="https://ko-fi.com/F1F31GN2GM">
    <img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="通过 Ko-fi 赞助" />
  </a>
</p>

</div>

### 我们的赞助商

<div align="center">

<p>非常感谢所有赞助商的慷慨支持。</p>

<table width="100%">
  <tr>
    <td align="center" width="330">
      <a href="https://www.bigmodel.cn/claude-code">
        <img src="/docs/public/provider-icons/zhipu-cn-general.png" width="42" height="42" alt="智谱图标" />
        <br />
        <strong>Z智谱</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://aihubmix.com/">
        <img src="https://www.google.com/s2/favicons?domain=aihubmix.com&amp;sz=128" width="42" height="42" alt="AIHubmix 图标" />
        <br />
        <strong>AIHubmix</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://ai.burncloud.com">
        <img src="https://www.burncloud.com/favicon.png" width="42" height="42" alt="BurnCloud 图标" />
        <br />
        <strong>BurnCloud</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://share.302.ai/ZGVF9w">
        <img src="https://www.google.com/s2/favicons?domain=302.ai&amp;sz=128" width="42" height="42" alt="302.AI 图标" />
        <br />
        <strong>302.AI</strong>
      </a>
    </td>
  </tr>
  <tr>
    <td align="center" width="330">
      <a href="https://runapi.co/register?aff=IX1t">
        <img src="/docs/public/provider-icons/runapi.jpg" width="42" height="42" alt="RunAPI 图标" />
        <br />
        <strong>RunAPI</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://teamorouter.com/">
        <img src="/docs/public/provider-icons/teamorouter.png" width="42" height="42" alt="TeamoRouter 图标" />
        <br />
        <strong>TeamoRouter</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://code0.ai/agent/register/9n9jOsSnYQoemIVL?utm_source=miwu&amp;utm_medium=partner&amp;utm_campaign=miwu_2026&amp;utm_content=default">
        <img src="/docs/public/provider-icons/code0.png" width="42" height="42" alt="code0.ai 图标" />
        <br />
        <strong>code0.ai</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://console.claudeapi.com/agent/register/LbmB7Y9kPloyzhwF?utm_source=miwu&amp;utm_medium=partner&amp;utm_campaign=miwu_2026&amp;utm_content=default">
        <img src="/docs/public/provider-icons/claudeapi.png" width="42" height="42" alt="claudeapi 图标" />
        <br />
        <strong>claudeapi</strong>
      </a>
    </td>
  </tr>
  <tr>
    <td align="center" width="330">
      <a href="https://s.qiniu.com/AVjMVf">
        <img src="/docs/public/provider-icons/qiniu-ai.png" width="42" height="42" alt="七牛云 AI 图标" />
        <br />
        <strong>七牛云 AI</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://api.fenno.ai/register?redirect=/purchase?tab=subscription%26group=16&amp;aff=9HHHAB5QLAES">
        <img src="/docs/public/provider-icons/fenno.jpg" width="42" height="42" alt="Fenno.ai 图标" />
        <br />
        <strong>Fenno.ai</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://unity2.ai/register?source=miwu">
        <img src="/docs/public/provider-icons/unity2.jpg" width="42" height="42" alt="Unity2.Ai 图标" />
        <br />
        <strong>Unity2.Ai</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://www.infistar.cc/register?aff=MIWUMIWU&ref_source=link">
        <img src="/docs/public/provider-icons/infistar-ai.jpg" width="42" height="42" alt="无限星河图标" />
        <br />
        <strong>无限星河</strong>
      </a>
    </td>
  </tr>
</table>

<h4>社区赞助者</h4>

<table width="100%">
  <tr>
    <td align="center" width="220">@Simon Leischnig</td>
    <td align="center" width="220"><a href="https://github.com/duanshuaimin">@duanshuaimin</a></td>
    <td align="center" width="220"><a href="https://github.com/vrgitadmin">@vrgitadmin</a></td>
    <td align="center" width="220">@*o</td>
    <td align="center" width="220"><a href="https://github.com/ceilwoo">@ceilwoo</a></td>
    <td align="center" width="220">@*说</td>
  </tr>
  <tr>
    <td align="center" width="220">@*更</td>
    <td align="center" width="220">@K*g</td>
    <td align="center" width="220">@R*R</td>
    <td align="center" width="220"><a href="https://github.com/bobleer">@bobleer</a></td>
    <td align="center" width="220">@*苗</td>
    <td align="center" width="220">@*划</td>
  </tr>
  <tr>
    <td align="center" width="220"><a href="https://github.com/Clarence-pan">@Clarence-pan</a></td>
    <td align="center" width="220"><a href="https://github.com/carter003">@carter003</a></td>
    <td align="center" width="220">@S*r</td>
    <td align="center" width="220">@*晖</td>
    <td align="center" width="220">@*敏</td>
    <td align="center" width="220">@Z*z</td>
  </tr>
  <tr>
    <td align="center" width="220">@*然</td>
    <td align="center" width="220"><a href="https://github.com/cluic">@cluic</a></td>
    <td align="center" width="220">@*苗</td>
    <td align="center" width="220"><a href="https://github.com/PromptExpert">@PromptExpert</a></td>
    <td align="center" width="220">@*应</td>
    <td align="center" width="220"><a href="https://github.com/yusnake">@yusnake</a></td>
  </tr>
  <tr>
    <td align="center" width="220">@*飞</td>
    <td align="center" width="220">@董*</td>
    <td align="center" width="220">@*汀</td>
    <td align="center" width="220">@*涯</td>
    <td align="center" width="220">@*:-）</td>
    <td align="center" width="220">@**磊</td>
  </tr>
  <tr>
    <td align="center" width="220">@*琢</td>
    <td align="center" width="220">@*成</td>
    <td align="center" width="220">@Z*o</td>
    <td align="center" width="220">@*琨</td>
    <td align="center" width="220"><a href="https://github.com/congzhangzh">@congzhangzh</a></td>
    <td align="center" width="220">@*_</td>
  </tr>
  <tr>
    <td align="center" width="220">@Z*m</td>
    <td align="center" width="220">@*鑫</td>
    <td align="center" width="220">@c*y</td>
    <td align="center" width="220">@*昕</td>
    <td align="center" width="220"><a href="https://github.com/witsice">@witsice</a></td>
    <td align="center" width="220">@b*g</td>
  </tr>
  <tr>
    <td align="center" width="220">@*亿</td>
    <td align="center" width="220">@*辉</td>
    <td align="center" width="220">@JACK</td>
    <td align="center" width="220">@*光</td>
    <td align="center" width="220">@W*l</td>
    <td align="center" width="220"><a href="https://github.com/kesku">@kesku</a></td>
  </tr>
  <tr>
    <td align="center" width="220"><a href="https://github.com/biguncle">@biguncle</a></td>
    <td align="center" width="220">@二吉吉</td>
    <td align="center" width="220">@a*g</td>
    <td align="center" width="220">@*林</td>
    <td align="center" width="220">@*咸</td>
    <td align="center" width="220">@*明</td>
  </tr>
  <tr>
    <td align="center" width="220">@S*y</td>
    <td align="center" width="220">@f*o</td>
    <td align="center" width="220">@*智</td>
    <td align="center" width="220">@F*t</td>
    <td align="center" width="220">@r*c</td>
    <td align="center" width="220"><a href="https://github.com/qierkang">@qierkang</a></td>
  </tr>
  <tr>
    <td align="center" width="220">@*军</td>
    <td align="center" width="220"><a href="https://github.com/snrise-z">@snrise-z</a></td>
    <td align="center" width="220">@*王</td>
    <td align="center" width="220"><a href="https://github.com/greatheart1000">@greatheart1000</a></td>
    <td align="center" width="220">@*王</td>
    <td align="center" width="220">@zcutlip</td>
  </tr>
  <tr>
    <td align="center" width="220"><a href="https://github.com/Peng-YM">@Peng-YM</a></td>
    <td align="center" width="220">@*更</td>
    <td align="center" width="220">@*.</td>
    <td align="center" width="220">@F*t</td>
    <td align="center" width="220">@*政</td>
    <td align="center" width="220">@*铭</td>
  </tr>
  <tr>
    <td align="center" width="220">@*叶</td>
    <td align="center" width="220">@七*o</td>
    <td align="center" width="220">@*青</td>
    <td align="center" width="220">@**晨</td>
    <td align="center" width="220">@*远</td>
    <td align="center" width="220">@*霄</td>
  </tr>
  <tr>
    <td align="center" width="220">@**吉</td>
    <td align="center" width="220">@**飞</td>
    <td align="center" width="220">@**驰</td>
    <td align="center" width="220">@x*g</td>
    <td align="center" width="220">@**东</td>
    <td align="center" width="220">@*落</td>
  </tr>
  <tr>
    <td align="center" width="220">@哆*k</td>
    <td align="center" width="220">@*涛</td>
    <td align="center" width="220"><a href="https://github.com/WitMiao">@苗大</a></td>
    <td align="center" width="220">@*呢</td>
    <td align="center" width="220">@d*u</td>
    <td align="center" width="220">@crizcraig</td>
  </tr>
  <tr>
    <td align="center" width="220">s*s</td>
    <td align="center" width="220">*火</td>
    <td align="center" width="220">*勤</td>
    <td align="center" width="220">**锟</td>
    <td align="center" width="220">*涛</td>
    <td align="center" width="220">**明</td>
  </tr>
  <tr>
    <td align="center" width="220">*知</td>
    <td align="center" width="220">*语</td>
    <td align="center" width="220">*瓜</td>
    <td align="center" width="220">**新</td>
    <td align="center" width="220"></td>
    <td align="center" width="220"></td>
  </tr>
</table>

<sub>如果你的名字被打码，请通过我的主页邮箱联系我更新为 GitHub 用户名。</sub>

</div>

## 许可证

本项目基于 [MIT License](LICENSE) 发布。
