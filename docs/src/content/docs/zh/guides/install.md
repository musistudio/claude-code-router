---
title: 安装并启动 miwu
pageTitle: 安装并启动 miwu
eyebrow: 快速开始
lead: 按运行场景在桌面应用、npm CLI 和 Docker 三种发行方式中选择并完成安装，了解 RestAI 原生网关与可选构建特性，并验证管理界面与网关地址。
---

## 选择发行方式

| 方式 | 适合场景 | 入口 | 默认管理地址 | 默认网关地址 |
| --- | --- | --- | --- | --- |
| 桌面应用 | 日常本机使用、托盘监控、多开 Agent App、浏览器集成与桌面专属能力 | 应用窗口、`miwu-app` | 应用内窗口 | `http://127.0.0.1:3456` |
| npm CLI | 终端、SSH、无 Electron 环境、进程管理器托管 | `miwu` | `http://127.0.0.1:3458` | `http://127.0.0.1:3456` |
| Docker | 常驻服务器、容器运维、统一反向代理入口 | Nginx | 与网关共用公开地址 | `http://127.0.0.1:3458`（默认端口映射） |

桌面版与 CLI 中，管理 UI 与模型网关运行在不同端口：CLI 管理端口默认 `3458`，模型网关端口默认 `3456`（内部核心端口 `3457`）；Docker 通过容器内 Nginx（`8080`）把管理 UI 与模型网关合并到同一公开入口。

## 安装桌面应用

1. 打开 [最新桌面版发布页](https://github.com/musistudio/claude-code-router/releases/latest)。
2. 按系统下载对应安装包：macOS（Apple Silicon `.dmg` / Intel `.dmg`）、Windows（`.exe`）、Linux（`.AppImage`）。
3. 安装并启动 **miwu**。应用启动后默认进入 **工作台 → 配置** 页面。
4. 添加至少一个供应商和模型；如需要为外部客户端鉴权，可在左侧 **高级 → API KEY** 创建客户端 Key。
5. 点击顶部标题栏居中的 **启动服务**。运行后，模型网关默认监听 `http://127.0.0.1:3456`，点击地址气泡可查看并复制本机回环或局域网地址。

开机自启、端口、代理和界面语言等设置均位于顶部工具栏的 **设置 → 通用**（快捷键 `⌘,` / `Ctrl+,`）。

## 安装 npm CLI

npm CLI 需要 **Node.js 22.16 及以上的 22.x 版本或 Node.js 24+**（内置 `node:sqlite`，无需单独编译 SQLite 原生模块）：

```sh
npm install -g @musistudio/miwu@latest
miwu ui
```

npm 包提供 `miwu` 命令。桌面版提供 `miwu-app` 命令并处理 `miwu://` 链接。

升级前请备份原配置目录。新版默认读取 `~/.miwu`（Windows 为 `%APPDATA%\miwu`），不会自动移动原目录。请同步更新启动脚本、以 `MIWU_` 开头的环境变量和 Docker 卷挂载。

`miwu ui` 会启动后台管理服务与原生 RestAI 模型网关，并在默认浏览器打开带认证参数的管理界面。无桌面环境或 SSH 下请使用 `miwu ui --no-open`，由进程管理器前台托管请使用 `miwu serve --no-open`。完整命令参考见 [CLI 安装与命令参考](../cli/)。

## 使用 Docker

在源码仓库根目录执行：

```sh
npm run docker:compose:up
```

打开容器日志打印的管理地址（默认 `http://127.0.0.1:3458/?miwu_web_token=<token>`）。Docker 镜像会在构建阶段编译原生 `miwu-restai` 网关，并通过 Nginx 单入口同时提供管理 UI 和模型网关路由。端口、鉴权、持久化和远程部署说明见 [Docker 部署](../docker/)。

## 从源码构建与可选特性

如果从源码构建，请准备 **Node.js 22.16+（22.x）或 24+**、**Git** 与 **Rust stable**（用于编译 `native/` 下的 `miwu-restai` 原生网关），在仓库根目录运行 `npm ci` 后按需执行构建：

```sh
# 默认精简构建
npm run build:assets

# 包含全部可选特性的完整构建
npm run build:full

# 按需组合可选特性
MIWU_FEATURES=agentclaw,browser-tools npm run build:assets

# 本地打包桌面应用（产物输出到 release-local/）
npm run build:app:mac
npm run build:app:win
```

`MIWU_FEATURES` 为编译期开关，默认构建为精简核心，不携带可选扩展包：

| `MIWU_FEATURES` 选项 | 包含内容 |
| --- | --- |
| 默认留空 | RestAI 本地网关、Agent 接入、可视化路由、配置方案、miwu Cloud、诊断与扩展管理 |
| `agentclaw` | `@the-next-ai/bot-gateway-sdk`、IM Bot 工作进程、微信扫码与手机接力、**设置 → Bot 管理** |
| `browser-tools` | 内置浏览器自动化 MCP 与 Chrome 登录态导入 |
| `product-apps` | 内置 **Claude Design** 与 **Claude Ship** 运行时插件包 |
| `all` | 启用以上全部可选功能（等价于 `npm run build:full`） |

> 打包安装包或运行 `npm pack` 会触发资源重建；如需包含可选特性，请在同一命令环境中传入 `MIWU_FEATURES`（例如 `MIWU_FEATURES=all npm run build:app:mac`）。

## 验证安装

完成供应商配置并启动网关后：

1. 确认顶部地址胶囊呈青蓝色，左侧显示暂停图标。悬停在图标上可查看服务状态。
2. 访问当前部署的 `GET /health`，正常情况下返回 `200` 与运行状态（标准 IP 监听下模型请求响应会带 `x-miwu-engine: restai` 头）。
3. 使用已配置的 Agent（或带 miwu 客户端 Key 的兼容请求）发起一条最小模型请求。
4. 在 **工作台 → 诊断 → 请求** 开启请求日志后，核对请求模型、最终命中的供应商/模型、状态码和耗时。

管理界面可以独立于模型网关打开；在尚未配置供应商和模型时，Docker 的 `/health` 返回 `502` 属于正常行为。

## 数据位置

| 方式 | 配置目录 |
| --- | --- |
| 桌面 / CLI（macOS、Linux） | `~/.miwu` |
| 桌面 / CLI（Windows） | `%APPDATA%\miwu` |
| Docker | `/data/.miwu`（持久化挂载 `/data`） |

miwu 的权威配置存储在 `config.sqlite` 中，用量、请求日志和上下文归档分别存储在 `app-data/`（Windows 为同目录）下的 `usage.sqlite`、`request-logs.sqlite` 与 `context-archive.sqlite`。不要在 miwu 运行时直接编辑 SQLite 文件，导出备份请使用 **设置 → 通用 → 导出数据**。
