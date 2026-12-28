<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/miwu/logo-white.svg" />
    <img src="brand/miwu/logo.svg" width="252" alt="miwu" />
  </picture>
</h1>

### 在一个地方，管理你所有的 Agent 与 Provider

让 Claude Code、Claude Design、Codex、Antigravity、Grok CLI、Kimi CLI、Kilo Code、OpenCode、Pi、ZCode、WorkBuddy 和兼容 API 客户端连接你选择的供应商，并在一个应用里完成每次请求的路由、降级、增强与观测。

<p>
  <a href="#桌面端推荐"><img alt="下载桌面端" src="https://img.shields.io/badge/%E7%AB%8B%E5%8D%B3%E4%B8%8B%E8%BD%BD-%E6%A1%8C%E9%9D%A2%E5%AE%A2%E6%88%B7%E7%AB%AF-2563EB?style=for-the-badge&logo=github&logoColor=white" /></a>
  <a href="#快速开始"><img alt="快速开始" src="https://img.shields.io/badge/%E7%AB%8B%E5%8D%B3%E4%BD%BF%E7%94%A8-%E5%BF%AB%E9%80%9F%E5%BC%80%E5%A7%8B-16A34A?style=for-the-badge&logo=rocket&logoColor=white" /></a>
  <a href="https://ccrdesk.top/"><img alt="查看文档" src="https://img.shields.io/badge/%E6%B7%B1%E5%85%A5%E4%BA%86%E8%A7%A3-%E5%AE%8C%E6%95%B4%E6%96%87%E6%A1%A3-0F172A?style=for-the-badge&logo=readthedocs&logoColor=white" /></a>
</p>

<p>
  <a href="README.md"><img alt="English README" src="https://img.shields.io/badge/%F0%9F%87%AC%F0%9F%87%A7-English-000aff?style=flat" /></a>
  <a href="https://discord.gg/rdftVMaUcS"><img alt="Discord" src="https://img.shields.io/badge/Discord-%235865F2.svg?&logo=discord&logoColor=white" /></a>
  <a href="https://x.com/musistudio2026"><img alt="X" src="https://img.shields.io/badge/X-@musistudio2026-000000?logo=x&logoColor=white" /></a>
  <a href="https://github.com/musistudio/claude-code-router/blob/main/LICENSE"><img alt="License" src="https://img.shields.io/github/license/musistudio/claude-code-router" /></a>
</p>

<br />

<img src="blog/images/claude-code-router.png" width="820" alt="miwu 桌面端控制台" />

</div>

## 为什么使用 miwu？

miwu 是面向编程 Agent 的本地模型网关与控制平面。它为 Claude Code、Claude Design、Codex、Antigravity、Grok CLI、Kimi CLI、Kilo Code、OpenCode、Pi、ZCode、WorkBuddy 和兼容 API 客户端提供**一个稳定的本地入口**，让你在一个地方管理入口背后的供应商、模型、账号、路由规则与工具。

在 **工作台 → 配置 → 配置方案（Recipes）** 中可以预览、模拟、应用和撤销配置方案。详见[配置方案与可信应用](docs/recipes.md)，包含 CLI 示例、分享规则与应用授权说明。

你可以使用 miwu：

- **统一管理所有 Agent 与 Provider**，不再为每个客户端维护一套独立模型配置。
- **切换供应商或模型而不改变工作流**，无需反复修改 Agent 配置文件。
- **通过重试、凭据池、Key 轮换和 Fallback 保持请求可用**。
- **通过 Fusion 视觉、联网搜索、MCP 工具和按需发现扩展现有模型**。
- **通过请求日志、最终路由、耗时、Token、成本估算和账号状态了解真实运行情况**。

miwu 支持 OpenAI Chat / Responses、Anthropic Messages、Gemini Generate Content / Interactions、OpenRouter、DeepSeek、SiliconFlow、Moonshot、Kimi Code、Mistral、Z.AI、百炼以及自定义兼容供应商。

<details open>
<summary><strong>支持的 Agent</strong></summary>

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
      <a href="docs/src/content/docs/zh/configuration/agents/antigravity.md">
        <img src="/packages/ui/src/assets/agent-logos/antigravity.png" width="44" height="44" alt="Antigravity 图标" />
        <br />
        <strong>Antigravity (CLI & APP)</strong>
      </a>
    </td>
  </tr>
</table>

</div>

</details>

## 快速开始

**v3.1.6** 支持在 Codex 桌面应用中查看当前模型供应商的余额和用量，也可以为 Codex 配置档案指定原生生图和图片编辑所用的供应商与模型。 [发行说明](https://github.com/musistudio/claude-code-router/releases/tag/v3.1.6) · [Codex 配置指南](https://ccrdesk.top/configuration/agents/codex/)

### 桌面端（推荐）

1. <details open>
   <summary><strong>下载 miwu，选择 macOS、Windows 或 Linux 版本并启动应用。</strong></summary>

   <div align="center">

   <table width="100%">
     <tr>
       <td align="center" width="330">
         <a href="https://github.com/musistudio/claude-code-router/releases/download/v3.1.6/Claude-Code-Router_3.1.6.exe">
           <img src="/docs/public/platform-icons/windows.png" width="44" height="44" alt="Windows 图标" />
           <br />
           <strong>Windows</strong>
         </a>
       </td>
       <td align="center" width="330">
         <a href="https://github.com/musistudio/claude-code-router/releases/download/v3.1.6/Claude-Code-Router_3.1.6.AppImage">
           <img src="/docs/public/platform-icons/linux.png" width="44" height="44" alt="Linux 图标" />
           <br />
           <strong>Linux</strong>
         </a>
       </td>
       <td align="center" width="330">
         <a href="https://github.com/musistudio/claude-code-router/releases/download/v3.1.6/Claude-Code-Router_3.1.6-mac-Apple-Silicon-arm64.dmg">
           <img src="/docs/public/platform-icons/macos.png" width="44" height="44" alt="macOS 图标" />
           <br />
           <strong>macOS (Apple Silicon)</strong>
         </a>
       </td>
       <td align="center" width="330">
         <a href="https://github.com/musistudio/claude-code-router/releases/download/v3.1.6/Claude-Code-Router_3.1.6-mac-Intel-x64.dmg">
           <img src="/docs/public/platform-icons/macos.png" width="44" height="44" alt="macOS 图标" />
           <br />
           <strong>macOS (Intel)</strong>
         </a>
       </td>
     </tr>
   </table>

   </div>

   </details>

2. 启动后默认进入 **工作台 → 配置**（内置 `Claude Code` 与 `Codex` 档案）。点击 **Providers** 列新增按钮，通过智能粘贴（API Key / cURL / JSON / `.env` / URL / `ccr://recipe`）、本机自动发现或 30+ 预设接入供应商，核对地址、协议和模型后保存。Web 端扫描对象为网关所在主机。
3. 在 **Agents** 列点击档案打开右侧 **Agent 检查器**（或直接在五列关系图拖拽连线）绑定模型并选择 **miwu 隔离** 或 **全局默认** 范围；应用全局默认前请先核对主要客户端文件预览。
4. 点击顶部标题栏居中的 **启动服务**，默认网关地址为 `http://127.0.0.1:3456`。在 **工作台 → 诊断 → 请求** 开启请求日志后，用 Agent 发出一条请求，核对命中的供应商、模型、状态和耗时。新配置默认关闭请求日志与正文采集；会话分析在 **诊断 → 会话** 单独启用。
5. 使用 **工作台 → 配置 → 路由预演**（或 `miwu routing explain`）本地静态模拟命中与回退顺序，使用 **配置方案（Recipes）** 复用与导出配置，或用 **撤销上次编辑** 回滚最近一次路由修改。主动发起的真实连通性测试可能产生费用。

默认构建精简了 IM 接力、浏览器自动化和部分内置应用。参见[构建选项、接入命令与配置恢复](docs/local-workflow.md)。

### 让 AI 管理 miwu

打开桌面端的 **设置 → 通用 → 让 AI 使用miwu**，点击 **复制提示词**，交给能访问本机终端的 AI。桌面版已内置 `ccr-app`，无需另装 Node.js 或 npm 包。用 `ccr-app help --json` 查询命令，`ccr-app provider list` 查看供应商，`ccr-app agent --help` 查看档案配置方法。详见 [CLI 操作指南](docs/src/content/docs/zh/guides/cli.md)。

### miwu Cloud（CLI）

用 `miwu cloud server` 核对服务地址。自建部署可用 `miwu cloud server https://your-host.example` 保存可信地址，CLI 与桌面端共用。`CCR_CLOUD_URL` 优先于保存的配置，`miwu cloud server --default` 恢复打包默认值。

```sh
miwu cloud login
miwu cloud status
miwu cloud models
```

CLI 可以独立登录。管理员可使用 `miwu cloud login --admin <email>`，在隐藏提示中输入密码。可用 `miwu cloud login github` 或 `miwu cloud login google` 指定登录方式。加 `--no-browser` 可在同一台电脑手动打开链接。通过 SSH 使用时，运行 `miwu cloud login --device`，在可信浏览器登录网页，5 分钟内从控制台「设备与 CLI 登录」生成一次性码，90 秒内在终端隐藏输入。不要转发登录码。

如果账号已启用双因素认证，请在隐藏提示中输入六位动态口令或一次性恢复码。验证成功后，miwu 才会保存会话并绑定这台设备。

兑换码只充值到个人钱包，兑换前请确认当前付款账户。用 `miwu cloud connect <model>` 配置模型。运行 `miwu cloud test <model> --confirm` 会发送一次付费请求，最多输出 8 个 Token，显示请求编号和可计算的目录价估算，实际费用以账单为准。

用 `miwu cloud devices` 和 `miwu cloud remove-device <id>` 下线其他设备并撤销关联的 Cloud 密钥。旧版未绑定设备的密钥要单独撤销，第三方密钥要到对应供应商轮换。丢失同步密钥时，先确认本机配置完整可信，重新登录，用 `miwu cloud keygen` 生成并保存新密钥，5 分钟内运行 `miwu cloud reset-sync --confirm` 输入新密钥。此操作会永久替换旧云端快照。

#### 个人设备组网

登录后在桌面端的 miwu Cloud 中勾选本机模型并开始共享，或用下面的命令。将 `my-provider/my-model` 换成实际配置的供应商名和模型 ID。CLI 与桌面端在同一设备共用一个共享会话。

```sh
miwu cloud network key --confirm
miwu cloud network start my-provider/my-model
```

首条命令创建或替换组网密钥，请立即安全保存。保持第二条命令运行，按 Ctrl+C 停止共享。在另一终端运行 `miwu cloud network` 获取个人 Base URL 和包含设备 ID 的完整模型名。在 OpenAI 兼容客户端填写该地址、组网密钥和完整模型名即可使用 Chat Completions（含流式）。设备离线时请求失败，不会切换到付费模型。

`miwu cloud network usage` 查看最近 50 条请求的用量、价格和估算费用。Cloud 转发请求，不扣 Cloud 余额。供应商密钥留在设备上，供应商可能收费。使用 `miwu cloud network revoke --confirm` 撤销组网密钥。当前支持可由 RestAI 直连的供应商，暂不支持账号插件、自定义请求头和请求转换。

正式发布时通过构建变量 `CCR_CLOUD_RELEASE_URL` 指定官方 HTTPS 地址。

### miwu Cloud（桌面端）

点击右上角头像打开 **miwu Cloud**。新设备可在首次设置时选择「登录并同步配置」。开发环境默认连接 `http://127.0.0.1:3480`。使用其他部署时，请在启动应用前设置 `CCR_CLOUD_URL` 为对应的 HTTPS 地址。登录前请核对服务地址。

1. 桌面端仅支持通过 GitHub 或 Google 登录。在系统浏览器中完成授权后返回 miwu。管理员需先配置对应的登录插件，并为新用户开放注册。首次进入会开通默认币种的个人账务账户。
2. 点击「兑换充值码」，输入管理员发放的同币种充值码。首页显示可用余额，点右上角账户可查看总额与冻结金额。
3. 在「云端模型」勾选模型，点击「接入 miwu」。随后可在 Agent 配置档案中使用 `ccr-cloud` 供应商。扩大授权范围时会生成新密钥，旧密钥可在「账户 → 模型密钥」中撤销。退出登录不会自动撤销网关密钥。
4. 首台设备点击「设置同步」，生成独立同步密钥并存入密码管理器，确认保存后上传。新设备登录同一账户后，首次设置会提示恢复已有的云端配置。输入原同步密钥，点击「下载配置」并确认。也可稍后通过头像打开「同步」。后续手动点击「立即同步」，双端都有改动时选择保留的版本。下载前会在本机加密备份原配置，可在「更多操作」中恢复。

端到端加密覆盖供应商及凭据、路由、首选供应商、超时和虚拟模型。只向可信设备同步。同步密钥不会上传或自动保存，账户密码无法找回它。网关仍会处理模型请求。桌面端与同一配置目录中的 `miwu cloud` 命令共享会话、同步记录和加密格式。

### CLI

npm CLI 要求 Node.js 22.16 及以上的 22.x 版本或 Node.js 24+。无需 Electron，也能启动相同的模型网关与浏览器管理界面：

```sh
npm install -g @musistudio/claude-code-router@latest
miwu ui
```

npm 包同时提供 `miwu` 和 `ccr` 两个命令。已有脚本、`ccr://` 链接和本地配置可继续使用。

打开 `http://127.0.0.1:3458`，然后按照上面的 **接入供应商 → 绑定 Agent → 验证并启动** 流程操作。模型网关仍位于 `http://127.0.0.1:3456`。服务模式、鉴权和 Profile 命令见 [CLI 命令参考](https://ccrdesk.top/guides/cli/)。

### Docker

```sh
npm run docker:compose:up
```

Docker 默认通过 `http://127.0.0.1:3458` 提供管理界面与网关路由。Docker 在镜像内编译 RestAI 原生网关。存在 `../../restai` 时，npm 脚本会从该仓库导出锁定版本。远程暴露 miwu 前，请先阅读 [Docker 部署指南](https://ccrdesk.top/guides/docker/)。

## 构建桌面应用

请安装 Node.js 22.16 及以上的 22.x 版本或 Node.js 24+、Git 和 Rust stable，然后执行 `npm ci`。CLI 和 Electron 均使用内置的 `node:sqlite`，无需单独编译 SQLite 模块。本分支使用 [RestAI 原生内核](native/README.md)，构建和代理配置、当前兼容性限制见该文档。

| 目标 | 命令 | 产物目录 |
| --- | --- | --- |
| macOS 本地 DMG/ZIP | `npm run build:app:mac` | `release-local/` |
| Windows 本地 NSIS 安装包 | `npm run build:app:win` | `release-local/` |

请在 Windows x64 上打包 Windows 应用。推送 `v*` tag 时，release workflow 会分别在 macOS runner 和 `windows-latest` 上构建 macOS 与 Windows 产物。

## 工作方式

```text
Claude Code · Claude Design · Codex · Antigravity · Grok CLI · Kimi CLI · Kilo Code · OpenCode · Pi · ZCode · WorkBuddy · 兼容 API 客户端
                              │
                              ▼
                         miwu :3456
              配置档案 · 路由 · 凭据 · 工具 · 日志
                              │
                              ▼
                  命中的供应商、模型与账号
```

## 核心能力

| 能力领域 | 功能亮点 |
| --- | --- |
| **Agent** | Claude Code、Claude Design、Codex、Antigravity、Grok CLI、Kimi CLI、Kilo Code、OpenCode、Pi、ZCode 和 WorkBuddy 配置档案；模型覆盖；作用范围；环境变量；CLI / App 启动入口；多开工作流 |
| **供应商** | 内置预设和自定义端点；协议探测；模型发现；连通性检测；按支持情况导入本机登录态；单 Key 与凭据池 |
| **模型与路由** | 可搜索模型目录；用于任务选择的模型描述；Header / Body 条件；模型前缀；请求改写；重试；有序 Fallback |
| **工具与扩展** | Fusion 模型；MCP 按需发现；内置浏览器自动化；Chrome 登录态导入；wrapper / core gateway plugin；本地路由与虚拟模型 |
| **访问与额度** | 独立的 miwu 客户端 Key，可设置有效期以及本地请求、Token 和图片限额 |
| **日志与观测** | 请求 / 响应详情；最终供应商、模型与凭据；状态；耗时；Token；成本估算；工具调用；Agent 执行链路 |
| **AgentClaw** | 通过微信 iLink、企业微信、Slack、Discord、Telegram、LINE、飞书和钉钉接力 Agent |

## 准备好后，继续深入

完整文档位于 **[ccrdesk.top](https://ccrdesk.top/)**。

- [安装并启动 miwu](https://ccrdesk.top/guides/install/)
- [配置供应商](https://ccrdesk.top/guides/provider/)
- [了解路由与完整配置](https://ccrdesk.top/configuration/overview/)
- [配置方案](https://ccrdesk.top/configuration/recipes/) 与 [miwu Cloud](https://ccrdesk.top/configuration/cloud/)
- [使用 CLI](https://ccrdesk.top/guides/cli/)
- [通过 Docker 部署](https://ccrdesk.top/guides/docker/)
- [排查常见问题](https://ccrdesk.top/troubleshooting/)

## 支持与赞助

<div align="center">

<p>如果你觉得这个项目有帮助，欢迎赞助项目开发。非常感谢你的支持。</p>

<table>
  <tr>
    <td align="center" width="220">
      <a href="https://ko-fi.com/F1F31GN2GM">
        <img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="通过 Ko-fi 赞助" />
      </a>
      <br />
      <sub>通过 Ko-fi 单次赞助</sub>
    </td>
    <td align="center" width="220">
      <a href="https://paypal.me/musistudio1999">
        <img src="https://img.shields.io/badge/PayPal-Sponsor-003087?logo=paypal&logoColor=white" alt="通过 PayPal 赞助" />
      </a>
      <br />
      <sub>国际赞助通道</sub>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" width="220">
      <strong>支付宝</strong>
      <br />
      <img src="/blog/images/alipay.jpg" width="160" alt="支付宝收款码" />
    </td>
    <td align="center" width="220">
      <strong>微信支付</strong>
      <br />
      <img src="/blog/images/wechat.jpg" width="160" alt="微信支付收款码" />
    </td>
  </tr>
</table>

</div>

### 我们的赞助商

<div align="center">

<p>非常感谢所有赞助商的慷慨支持。</p>

<table width="100%">
  <tr>
    <td align="center" width="330">
      <a href="https://www.bigmodel.cn/claude-code?ic=FPF9IVAGFJ">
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
      <a href="https://code0.ai/agent/register/9n9jOsSnYQoemIVL?utm_source=claudecoderouter&amp;utm_medium=partner&amp;utm_campaign=claudecoderouter_2026&amp;utm_content=default">
        <img src="/docs/public/provider-icons/code0.png" width="42" height="42" alt="code0.ai 图标" />
        <br />
        <strong>code0.ai</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://console.claudeapi.com/agent/register/LbmB7Y9kPloyzhwF?utm_source=claudecoderouter&amp;utm_medium=partner&amp;utm_campaign=claudecoderouter_2026&amp;utm_content=default">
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
      <a href="https://unity2.ai/register?source=claudecoderouter">
        <img src="/docs/public/provider-icons/unity2.jpg" width="42" height="42" alt="Unity2.Ai 图标" />
        <br />
        <strong>Unity2.Ai</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://www.infistar.cc/register?aff=CCRCCR&ref_source=link">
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
