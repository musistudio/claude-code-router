---
title: miwu 文档
pageTitle: miwu 文档
eyebrow: 产品文档
lead: 介绍 miwu 的核心能力、架构与工作台结构、文档组织方式以及推荐的阅读顺序。第一次接触 miwu 时从这一页开始。
---

## miwu 能帮你做什么

miwu 是面向编程 Agent 的本地模型网关与控制平面，由 **RestAI 原生网关内核（`miwu-restai`）** 与 **Node.js 管理平面（内置 `node:sqlite`）** 组成。它为 Claude Code、Codex、Antigravity、Grok CLI、Kimi CLI、Kilo CLI、OpenCode、Pi、ZCode、WorkBuddy、Claude Design 以及兼容 OpenAI / Anthropic / Gemini 协议的客户端提供统一入口，让你在一个地方完成连接、路由、工具增强与诊断：

- **可视化连线与供应商管理**：在 **配置** 页面的五列关系图（Agents → Routes → Providers → Models → Tools）中拖拽连线，支持智能粘贴（API Key / cURL / JSON / `.env` / URL / `miwu://recipe`）、本机服务与凭据扫描、30+ 预设供应商、多 Key 凭据池及账号余额读取。
- **智能路由与路由预演**：支持条件规则、模型前缀、Node.js 路由脚本、请求改写、重试与有序回退；可通过 **路由预演** 与 `miwu routing explain` 本地静态模拟命中结果，且支持 **撤销上次编辑**。
- **配置方案（Recipes）与分享**：通过可校验、可预览、可撤销的 JSON 方案或无密钥 `miwu://recipe` 链接复用和分享供应商、路由、虚拟模型与档案配置。
- **miwu Cloud 云端能力**：支持云端模型接入、基于 AES-256-GCM 的端到端加密配置同步，以及通过出站加密隧道将本机直连模型共享给其他设备的 **设备组网**。
- **Fusion 组合模型与 MCP 工具**：为任意基础模型挂载内置视觉、联网搜索、生图、生视频或自定义 MCP 工具。为每个 MCP 服务选择直连或按需发现。
- **概览分析与诊断观测**：在 **概览** 查看请求热区、模型构成、延迟/成本散点与路由流向桑基图；在 **诊断** 按需开启 **请求** 日志与 **会话** 链路分析。
- **扩展与可信应用**：支持受 Node 权限隔离的 `application-v1` 可信应用、声明式 `providerPlugins`、wrapper / core gateway 插件，以及按构建选项启用的 **AgentClaw** IM 接力能力。

## 文档结构

顶部一级导航包含指南与各特色功能（Fusion、MCP 工具、智能路由、一键导入、扩展、AgentClaw）；**详细配置** 与 **Q&A** 位于左侧目录树，点击站点 Logo 返回首页：

| 分类 | 内容 |
| --- | --- |
| [文档](./) | miwu 核心能力、文档结构和推荐阅读路径 |
| [快速开始](guides/) | 桌面版、CLI、Docker 安装部署，以及接入供应商、连接 Agent 和开启诊断的首次上手流程 |
| [详细配置](configuration/overview/) | 对应工作台与设置页：概览仪表盘、供应商与连线配置、Agent 配置（含 11 个 Agent 专页）、配置方案、miwu Cloud、API KEY、诊断与观测、通用与服务配置、数据库位置与托盘 |
| [Fusion](fusion/) | 把基础模型与视觉、联网搜索、生图、生视频或自定义 MCP 工具组合成虚拟模型 |
| [MCP 工具](toolhub/) | 统一管理直连服务、按需发现和浏览器自动化 |
| [智能路由](routing/) | 通过可视化连线、路由预演、条件规则、脚本规则、请求改写与失败回退控制每次请求 |
| [一键导入](provider-import/) | 通过 `miwu://provider`、Manifest、`miwu://recipe` 链接或浏览器扩展导入供应商与方案 |
| [扩展](extensions/) | 安装与开发 `application-v1` 可信应用、wrapper 插件、core gateway 插件及市场清单 |
| [AgentClaw](agentclaw/) | 可选构建特性（`MIWU_FEATURES=agentclaw`），把本机 Agent 接入微信、企业微信、飞书、钉钉、Slack、Discord、Telegram、LINE 等 IM 平台 |

## 阅读路径

第一次使用 miwu 时，建议按以下顺序阅读：

1. [安装并启动 miwu](guides/install/)：在桌面应用、npm CLI 和 Docker 之间选择；完整命令见 [CLI 参考](guides/cli/)，容器部署见 [Docker 部署](guides/docker/)。
2. [接入供应商](guides/provider/)：通过智能粘贴、本机扫描或内置预设接入至少一个供应商，并验证模型与协议。
3. [接入 Agent 配置](guides/agent-profile/)：在 **配置** 页面为 Claude Code、Codex、Antigravity 等 Agent 绑定模型并启动验证。
4. [开启日志与观测](guides/observability/)：在 **诊断** 页面按需开启请求日志与会话分析，确认请求经由 miwu 网关转发。
5. 按需深入：[详细配置](configuration/overview/) 涵盖工作台全部功能；[配置方案](configuration/recipes/) 与 [miwu Cloud](configuration/cloud/) 覆盖复用与同步；[智能路由](routing/)、[Fusion](fusion/)、[MCP 工具](toolhub/)、[扩展](extensions/) 覆盖进阶能力；排查问题请查阅 [Q&A](troubleshooting/)。
