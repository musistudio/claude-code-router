<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/miwu/logo-white.svg" />
    <img src="brand/miwu/logo.svg" width="252" alt="miwu" />
  </picture>
</h1>

### Manage every agent and provider from one place.

Connect Claude Code, Claude Design, Codex, Antigravity, Grok CLI, Kimi CLI, Kilo Code, OpenCode, Pi, ZCode, WorkBuddy, and compatible API clients to the providers you choose—then route, fail over, extend, and observe every request from one app.

<p>
  <a href="https://github.com/musistudio/claude-code-router/releases"><img alt="Download Desktop" src="https://img.shields.io/badge/Download-Desktop_App-2563EB?style=for-the-badge&logo=github&logoColor=white" /></a>
  <a href="#quick-start"><img alt="Quick Start" src="https://img.shields.io/badge/Get_Started-Quick_Start-16A34A?style=for-the-badge&logo=rocket&logoColor=white" /></a>
  <a href="https://ccrdesk.top/"><img alt="Read the Docs" src="https://img.shields.io/badge/Explore-Documentation-0F172A?style=for-the-badge&logo=readthedocs&logoColor=white" /></a>
</p>

<p>
  <a href="README_zh.md"><img alt="Chinese README" src="https://img.shields.io/badge/%F0%9F%87%A8%F0%9F%87%B3-%E4%B8%AD%E6%96%87%E7%89%88-ff0000?style=flat" /></a>
  <a href="https://discord.gg/rdftVMaUcS"><img alt="Discord" src="https://img.shields.io/badge/Discord-%235865F2.svg?&logo=discord&logoColor=white" /></a>
  <a href="https://x.com/musistudio2026"><img alt="X" src="https://img.shields.io/badge/X-@musistudio2026-000000?logo=x&logoColor=white" /></a>
  <a href="https://github.com/musistudio/claude-code-router/blob/main/LICENSE"><img alt="License" src="https://img.shields.io/github/license/musistudio/claude-code-router" /></a>
</p>

<br />

<img src="blog/images/miwu.png" width="820" alt="miwu Desktop dashboard" />

</div>

## Why use miwu?

miwu is a local model gateway and control plane for coding agents. It gives Claude Code, Claude Design, Codex, Antigravity, Grok CLI, Kimi CLI, Kilo Code, OpenCode, Pi, ZCode, WorkBuddy, and compatible API clients **one stable local endpoint**, while you manage the providers, models, accounts, routing rules, and tools behind it from one place.

Use miwu to:

- **Manage all agents and providers together** instead of maintaining a separate model configuration for every client.
- **Switch providers or models without changing your workflow** or repeatedly editing agent configuration files.
- **Keep requests running** with retries, credential pools, key rotation, and ordered fallback models.
- **Add capabilities to existing models** with Fusion vision, web search, MCP tools, and on-demand discovery.
- **See what actually happened** through request logs, resolved routes, latency, token usage, cost estimates, and account status.

miwu supports OpenAI Chat / Responses, Anthropic Messages, Gemini Generate Content / Interactions, OpenRouter, DeepSeek, SiliconFlow, Moonshot, Kimi Code, Mistral, Z.AI, Bailian, and custom compatible providers.

<details open>
<summary><strong>Supported Agents</strong></summary>

<div align="center">

<table width="100%">
  <tr>
    <td align="center" width="20%">
      <a href="https://github.com/anthropics/claude-code">
        <img src="/packages/ui/src/assets/agent-logos/claude-code.png" width="44" height="44" alt="Claude Code logo" />
        <br />
        <strong>Claude Code (CLI & APP)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://github.com/openai/codex">
        <img src="/packages/ui/src/assets/agent-logos/codex.png" width="44" height="44" alt="Codex logo" />
        <br />
        <strong>Codex (CLI & APP)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://github.com/xai-org/grok-build">
        <img src="/packages/ui/src/assets/agent-logos/grok.ico" width="44" height="44" alt="Grok CLI logo" />
        <br />
        <strong>Grok CLI (CLI)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://github.com/MoonshotAI/kimi-cli">
        <img src="/docs/public/provider-icons/moonshot.ico" width="44" height="44" alt="Kimi CLI logo" />
        <br />
        <strong>Kimi CLI (CLI)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://kilo.ai/">
        <img src="/packages/ui/src/assets/agent-logos/kilo.svg" width="44" height="44" alt="Kilo Code logo" />
        <br />
        <strong>Kilo Code (CLI)</strong>
      </a>
    </td>
  </tr>
  <tr>
    <td align="center" width="20%">
      <a href="https://github.com/anomalyco/opencode">
        <img src="/packages/ui/src/assets/agent-logos/opencode.ico" width="44" height="44" alt="OpenCode logo" />
        <br />
        <strong>OpenCode (CLI & APP)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://github.com/earendil-works/pi">
        <img src="/packages/ui/src/assets/agent-logos/pi.svg" width="44" height="44" alt="Pi logo" />
        <br />
        <strong>Pi (CLI)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://zcode.z.ai/en">
        <img src="/packages/ui/src/assets/agent-logos/zcode.png" width="44" height="44" alt="ZCode logo" />
        <br />
        <strong>ZCode (APP)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://www.anthropic.com/news/claude-design-anthropic-labs">
        <img src="/packages/ui/src/assets/agent-logos/claude-code.png" width="44" height="44" alt="Claude Design logo" />
        <br />
        <strong>Claude Design (APP)</strong>
      </a>
    </td>
    <td align="center" width="20%">
      <a href="https://www.workbuddy.ai/">
        <img src="/packages/ui/src/assets/agent-logos/workbuddy.png" width="44" height="44" alt="WorkBuddy logo" />
        <br />
        <strong>WorkBuddy (APP)</strong>
      </a>
    </td>
  </tr>
  <tr>
    <td align="center" width="20%">
      <a href="docs/src/content/docs/en/configuration/agents/antigravity.md">
        <img src="/packages/ui/src/assets/agent-logos/antigravity.png" width="44" height="44" alt="Antigravity logo" />
        <br />
        <strong>Antigravity (CLI & APP)</strong>
      </a>
    </td>
  </tr>
</table>

</div>

</details>

## Quick Start

In **v3.1.6**, the Codex desktop app shows the current model provider's balance and usage. Codex profiles can route native image generation and editing through a configured Images API provider. [Release notes](https://github.com/musistudio/claude-code-router/releases/tag/v3.1.6) · [Codex setup](https://ccrdesk.top/en/configuration/agents/codex/)

### Desktop app (recommended)

1. <details open>
   <summary><strong>Download miwu for macOS, Windows, or Linux, then launch the app.</strong></summary>

   <div align="center">

   <table width="100%">
     <tr>
       <td align="center" width="330">
         <a href="https://github.com/musistudio/claude-code-router/releases/latest">
           <img src="/docs/public/platform-icons/windows.png" width="44" height="44" alt="Windows logo" />
           <br />
           <strong>Windows</strong>
         </a>
       </td>
       <td align="center" width="330">
         <a href="https://github.com/musistudio/claude-code-router/releases/latest">
           <img src="/docs/public/platform-icons/linux.png" width="44" height="44" alt="Linux logo" />
           <br />
           <strong>Linux</strong>
         </a>
       </td>
       <td align="center" width="330">
         <a href="https://github.com/musistudio/claude-code-router/releases/latest">
           <img src="/docs/public/platform-icons/macos.png" width="44" height="44" alt="macOS logo" />
           <br />
           <strong>macOS (Apple Silicon)</strong>
         </a>
       </td>
       <td align="center" width="330">
         <a href="https://github.com/musistudio/claude-code-router/releases/latest">
           <img src="/docs/public/platform-icons/macos.png" width="44" height="44" alt="macOS logo" />
           <br />
           <strong>macOS (Intel)</strong>
         </a>
       </td>
     </tr>
   </table>

   </div>

   </details>

2. miwu opens directly on **Workspace → Configuration**, with default `Claude Code` and `Codex` profiles ready to bind. Click the add button in **Providers** to connect via preset, local discovery, or smart paste (API key, cURL, JSON, `.env`, URL, or `miwu://recipe`), then review its endpoint, protocol, and models.
3. Click any agent in the **Agents** column to open **Agent Inspector** (or drag a wire on the 5-column canvas) to bind a model and pick **miwu-scoped** or **Global** scope. Review the primary client files preview before applying a global default.
4. Click **Start service** in the top title bar. The gateway defaults to `http://127.0.0.1:3456`. Enable request logging under **Workspace → Diagnostics → Requests**, send a prompt from your agent, and inspect the resolved provider, model, status, and latency. Request logs and body capture default to off in new configurations; enabling request logs also powers **Diagnostics → Sessions**.
5. Use **Workspace → Configuration → Route preview** (or `miwu routing explain`) to simulate rule matches and fallback order locally, **Recipes** to import/export shareable configs, and **Undo last edit** to roll back recent routing edits. Live connectivity probes may incur charges.

The default build omits AgentClaw messaging, browser automation, and the bundled Design and Ship apps. Run `npm run build:full` for all optional assets or set `MIWU_FEATURES=all` before packaging. See the [local workflow and build notes (Chinese)](docs/local-workflow.md).

### Manage miwu with an AI assistant

In **Settings → General → Let AI use miwu**, copy the prompt for an assistant with terminal access. Desktop bundles `miwu-app` and its runtime. Run `miwu-app help --json` to discover commands, `miwu-app provider list` to list providers and `miwu-app agent --help` to configure profiles. See the [CLI guide](docs/src/content/docs/en/guides/cli.md).

### miwu Cloud CLI

Check the server with `miwu cloud server`. For a private deployment, run `miwu cloud server https://your-host.example` with your trusted origin. The CLI and desktop share this setting. `MIWU_CLOUD_URL` overrides it. `miwu cloud server --default` restores the build default.

```sh
miwu cloud login
miwu cloud status
miwu cloud models
```

The CLI can sign in independently. Administrators can use `miwu cloud login --admin <email>` and enter their password at the hidden prompt. Choose GitHub or Google with `miwu cloud login github` or `miwu cloud login google`. Use `--no-browser` to open the link manually on the same machine. Over SSH, use `miwu cloud login --device`. Sign into the web console on a trusted browser, generate a single-use code under Devices within five minutes of signing in, then paste it into the hidden prompt within 90 seconds. Keep it private.

If your account uses two-factor authentication, enter a six-digit authenticator code or a one-time recovery code at the hidden prompt. miwu saves the session and links this device only after verification succeeds.

Check who pays for inference before redeeming a voucher. Vouchers credit the personal wallet. Run `miwu cloud connect <model>` to configure a model. `miwu cloud test <model> --confirm` sends one paid request with an eight-token output limit and displays the request ID and a price estimate when available. Check Billing for the settled amount.

Use `miwu cloud devices` and `miwu cloud remove-device <id>` to sign out another device and revoke its linked Cloud keys. Revoke older unbound keys separately and rotate third-party credentials with their providers. If you lose the sync key, confirm a trusted local copy exists, sign in again, generate and save a new key with `miwu cloud keygen`, then use `miwu cloud reset-sync --confirm` within five minutes. This permanently replaces the encrypted cloud copy with your local settings.

#### Personal device network

Sign in, then select local models under miwu Cloud on desktop or use the commands below. Replace `my-provider/my-model` with your configured provider and model ID. The CLI and desktop share one session per device.

```sh
miwu cloud network key --confirm
miwu cloud network start my-provider/my-model
```

Store the new key securely. Issuing a key replaces the previous one. Keep the second command running and press Ctrl+C to stop. Run `miwu cloud network` in another terminal for your personal base URL and the full model ID, including the device ID. Use that URL, network key and model ID in an OpenAI-compatible Chat Completions client. Streaming is supported. An offline device never falls back to a paid model.

`miwu cloud network usage` lists the last 50 requests with token counts, rates and estimated cost. Cloud relays the requests without debiting your balance. Provider keys stay on the device and your provider may charge you. Revoke the network key with `miwu cloud network revoke --confirm`. Sharing currently requires a direct RestAI provider without account plugins, custom headers or request transformations.

Official builds use `MIWU_CLOUD_RELEASE_URL` set to an HTTPS origin at build time.

### miwu Cloud on desktop

Click your avatar in the sidebar footer (or upper-right corner when the sidebar is collapsed) to open **miwu Cloud**. On a new device, choose **Sign in to sync settings** during setup. Development builds default to `http://127.0.0.1:3480`. For another deployment, set `MIWU_CLOUD_URL` to its HTTPS origin before launching the app. Check the server address before signing in.

1. The desktop app supports GitHub and Google sign-in only. Complete authorization in your system browser. The administrator must configure the chosen provider and enable sign-ups for new users. First access opens a personal wallet in the default currency.
2. Choose **Redeem code** and enter an administrator-issued voucher in your wallet currency. The dashboard shows available funds. Open **Account** at the top right for the total balance and holds.
3. Select chat models under **Cloud models**, then click **Add to miwu**. Choose the `miwu-cloud` provider in an agent profile. Expanding permissions creates a new API key. Revoke unused keys under **Account → Model keys**. Signing out leaves gateway keys active.
4. Choose **Set up sync** on the first device, generate a separate key and save it in a password manager before uploading. When you sign in during setup on another device, miwu offers to restore existing cloud settings. Enter the original sync key, choose **Download** and confirm. You can also open **Sync** later from your avatar. Use **Sync now** for manual updates. Conflicting changes require a choice. Downloads first create a local encrypted backup. Restore it under **More actions**.

End-to-end encryption covers providers and credentials, routing, preferred provider, timeout and virtual models. Only sync to trusted devices. The sync key is never uploaded or saved automatically. Resetting your account password cannot recover it. The gateway still processes inference requests. Desktop and `miwu cloud` share a session, sync history and encrypted format when using the same configuration directory.

### CLI

The npm CLI requires Node.js 22.16+ (22.x) or 24+. It starts the same gateway and a browser-based management UI without Electron:

```sh
npm install -g @musistudio/miwu@latest
miwu ui
```

The npm package installs the `miwu` command. Desktop uses `miwu-app` and handles `miwu://` links.

Back up your configuration before upgrading. The new default directory is `~/.miwu` (`%APPDATA%\miwu` on Windows). The app leaves the previous directory in place. Update launch scripts, environment variables to use the `MIWU_` prefix, and Docker volume mounts.

Open `http://127.0.0.1:3458`, then follow the same **connect provider → bind agent → verify and start** flow above. The model gateway remains at `http://127.0.0.1:3456`. See the [CLI reference](https://ccrdesk.top/en/guides/cli/) for service modes, authentication, and profile commands.

### Docker

```sh
npm run docker:compose:up
```

Docker exposes the management UI and gateway routes through `http://127.0.0.1:3458` by default. Docker compiles the native RestAI gateway inside the image. The npm script uses the pinned commit from `../../restai` when available. Read the [Docker deployment guide](https://ccrdesk.top/en/guides/docker/) before exposing miwu remotely.

## Build desktop apps

Install Node.js 22.16+ on the 22.x line or Node.js 24+, Git and stable Rust, then run `npm ci`. miwu uses the built-in `node:sqlite` module in both Node.js and Electron. This branch builds a native RestAI host. See the [build, proxy and compatibility notes](native/README.md) in Chinese.

| Target | Command | Output |
| --- | --- | --- |
| macOS local DMG/ZIP | `npm run build:app:mac` | `release-local/` |
| Windows local NSIS installer | `npm run build:app:win` | `release-local/` |

Run Windows app packaging on Windows x64. The release workflow builds macOS on macOS runners and Windows on `windows-latest` when a `v*` tag is pushed.

## How it works

```text
Claude Code · Claude Design · Codex · Antigravity · Grok CLI · Kimi CLI · Kilo Code · OpenCode · Pi · ZCode · WorkBuddy · Compatible API clients
                              │
                              ▼
                         miwu :3456
          Profiles · Routing · Credentials · Tools · Logs
                              │
                              ▼
             Selected provider, model, and account
```

## Core capabilities

| Area | Highlights |
| --- | --- |
| **Agents** | Profiles for Claude Code, Claude Design, Codex, Antigravity, Grok CLI, Kimi CLI, Kilo Code, OpenCode, Pi, ZCode, and WorkBuddy; model overrides; scopes; environment settings; CLI and app launch entries; multi-instance workflows |
| **Providers** | Presets and custom endpoints; protocol probing; model discovery; connectivity checks; local login import where supported; single keys and credential pools |
| **Models & routing** | Searchable catalog; model descriptions for task selection; conditions on headers and bodies; prefixes; rewrites; retries; ordered fallbacks |
| **Tools & extensions** | Fusion models; on-demand discovery; built-in browser automation; Chrome login-state import; wrapper and core gateway plugins; local routes and virtual models |
| **Access & quotas** | Separate miwu client keys with expiration and local request, token, and image limits |
| **Observability** | Request and response details; resolved provider, model, and credential; status; latency; tokens; estimated cost; tool calls; agent traces |
| **AgentClaw** | Agent relay through Weixin iLink, WeCom, Slack, Discord, Telegram, LINE, Feishu, and DingTalk |

## Go deeper when you are ready

The complete documentation lives at **[ccrdesk.top](https://ccrdesk.top/)**.

- [Install and launch miwu](https://ccrdesk.top/en/guides/install/)
- [Configure providers](https://ccrdesk.top/en/guides/provider/)
- [Explore routing and configuration](https://ccrdesk.top/en/configuration/overview/)
- [Recipes](https://ccrdesk.top/en/configuration/recipes/) and [miwu Cloud](https://ccrdesk.top/en/configuration/cloud/)
- [Use the CLI](https://ccrdesk.top/en/guides/cli/)
- [Deploy with Docker](https://ccrdesk.top/en/guides/docker/)
- [Troubleshoot common issues](https://ccrdesk.top/en/troubleshooting/)

## Support & Sponsoring

<div align="center">

<p>If you find this project helpful, please consider sponsoring its development. Your support is greatly appreciated.</p>

<table>
  <tr>
    <td align="center" width="220">
      <a href="https://ko-fi.com/F1F31GN2GM">
        <img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="Support on Ko-fi" />
      </a>
      <br />
      <sub>One-time support via Ko-fi</sub>
    </td>
    <td align="center" width="220">
      <a href="https://paypal.me/musistudio1999">
        <img src="https://img.shields.io/badge/PayPal-Sponsor-003087?logo=paypal&logoColor=white" alt="Sponsor with PayPal" />
      </a>
      <br />
      <sub>International sponsorship</sub>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" width="220">
      <strong>Alipay</strong>
      <br />
      <img src="/blog/images/alipay.jpg" width="160" alt="Alipay QR code" />
    </td>
    <td align="center" width="220">
      <strong>WeChat Pay</strong>
      <br />
      <img src="/blog/images/wechat.jpg" width="160" alt="WeChat Pay QR code" />
    </td>
  </tr>
</table>

</div>

### Our Sponsors

<div align="center">

<p>A huge thank you to all our sponsors for their generous support.</p>

<table width="100%">
  <tr>
    <td align="center" width="330">
      <a href="https://www.bigmodel.cn/claude-code?ic=FPF9IVAGFJ">
        <img src="/docs/public/provider-icons/zhipu-cn-general.png" width="42" height="42" alt="Zhipu icon" />
        <br />
        <strong>Z智谱</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://aihubmix.com/">
        <img src="https://www.google.com/s2/favicons?domain=aihubmix.com&amp;sz=128" width="42" height="42" alt="AIHubmix icon" />
        <br />
        <strong>AIHubmix</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://ai.burncloud.com">
        <img src="https://www.burncloud.com/favicon.png" width="42" height="42" alt="BurnCloud icon" />
        <br />
        <strong>BurnCloud</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://share.302.ai/ZGVF9w">
        <img src="https://www.google.com/s2/favicons?domain=302.ai&amp;sz=128" width="42" height="42" alt="302.AI icon" />
        <br />
        <strong>302.AI</strong>
      </a>
    </td>
  </tr>
  <tr>
    <td align="center" width="330">
      <a href="https://runapi.co/register?aff=IX1t">
        <img src="/docs/public/provider-icons/runapi.jpg" width="42" height="42" alt="RunAPI icon" />
        <br />
        <strong>RunAPI</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://teamorouter.com/">
        <img src="/docs/public/provider-icons/teamorouter.png" width="42" height="42" alt="TeamoRouter icon" />
        <br />
        <strong>TeamoRouter</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://code0.ai/agent/register/9n9jOsSnYQoemIVL?utm_source=miwu&amp;utm_medium=partner&amp;utm_campaign=miwu_2026&amp;utm_content=default">
        <img src="/docs/public/provider-icons/code0.png" width="42" height="42" alt="code0.ai icon" />
        <br />
        <strong>code0.ai</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://console.claudeapi.com/agent/register/LbmB7Y9kPloyzhwF?utm_source=miwu&amp;utm_medium=partner&amp;utm_campaign=miwu_2026&amp;utm_content=default">
        <img src="/docs/public/provider-icons/claudeapi.png" width="42" height="42" alt="claudeapi icon" />
        <br />
        <strong>claudeapi</strong>
      </a>
    </td>
  </tr>
  <tr>
    <td align="center" width="330">
      <a href="https://s.qiniu.com/AVjMVf">
        <img src="/docs/public/provider-icons/qiniu-ai.png" width="42" height="42" alt="Qiniu Cloud AI icon" />
        <br />
        <strong>Qiniu Cloud AI</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://api.fenno.ai/register?redirect=/purchase?tab=subscription%26group=16&amp;aff=9HHHAB5QLAES">
        <img src="/docs/public/provider-icons/fenno.jpg" width="42" height="42" alt="Fenno.ai icon" />
        <br />
        <strong>Fenno.ai</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://unity2.ai/register?source=miwu">
        <img src="/docs/public/provider-icons/unity2.jpg" width="42" height="42" alt="Unity2.Ai icon" />
        <br />
        <strong>Unity2.Ai</strong>
      </a>
    </td>
    <td align="center" width="330">
      <a href="https://www.infistar.cc/register?aff=CCRCCR&ref_source=link">
        <img src="/docs/public/provider-icons/infistar-ai.jpg" width="42" height="42" alt="无限星河 icon" />
        <br />
        <strong>无限星河</strong>
      </a>
    </td>
  </tr>
</table>

<h4>Community Sponsors</h4>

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

<sub>If your name is masked, please contact me via my homepage email to update it with your GitHub username.</sub>

</div>

## License

This project is licensed under the [MIT License](LICENSE).
