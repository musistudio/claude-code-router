---
title: Claude Code Router 详细配置
pageTitle: 详细配置
eyebrow: 详细配置
lead: 详细配置按应用内的实际顺序拆成独立页面，覆盖概览、供应商、Agent 配置、API 密钥、日志与可观测性、服务，以及设置中的配置数据库和托盘。AgentClaw、Fusion、ToolHub、智能路由、一键导入和扩展在顶部一级目录单独说明。
---

## 页面结构

详细配置文档已经拆成独立页面。左侧目录中的每一项都会进入一个页面；当前页面内的标题由右侧大纲负责。主页页面跟随应用左侧主导航顺序；设置页单独分组，并按设置弹窗顺序排列。

## 主页页面

| 页面 | 内容 |
| --- | --- |
| 概览仪表盘 | 系统状态、账户余额、用量组件、布局编辑和分享卡片 |
| 供应商配置 | 上游服务、协议、基础 URL、模型列表和凭据 |
| Agent 配置 | Agent 启动方式、模型、作用范围、多开和 Bot 绑定 |
| API 密钥 | 客户端访问 Key、过期时间和本地限额 |
| 日志与可观测性 | 请求日志、Agent 执行追踪、工具调用和工具结果 |
| 服务配置 | Host、Port、代理模式、系统代理、网络捕获和 CA 证书 |

## 设置页

| 页面 | 内容 |
| --- | --- |
| 配置数据库位置 | 桌面 App 维护的 SQLite 配置数据库位置 |
| 托盘配置 | 托盘图标、余额进度条和托盘窗口组件 |

## 内容关系

概览仪表盘用于查看系统状态和用量；供应商配置覆盖上游模型服务如何进入 CCR；Agent 配置页面覆盖 Claude Code、Codex、Droid CLI / Factory、OpenCode、Grok CLI、Kimi CLI、Kilo CLI、Pi、ZCode 和 Claude Design 的启动、多开与模型选择；API 密钥控制客户端访问 CCR；日志与可观测性覆盖请求日志和 Agent 执行链路；服务配置控制本地网关监听和代理能力。配置数据库位置和托盘配置对应设置弹窗中的同名配置页。需要配置特色能力时，进入顶部的 [AgentClaw](/agentclaw/)、[Fusion](/fusion/)、[ToolHub](/toolhub/)、[智能路由](/routing/)、[一键导入](/provider-import/) 或 [扩展](/extensions/)。
