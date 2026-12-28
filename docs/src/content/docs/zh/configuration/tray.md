---
title: 托盘配置
pageTitle: 托盘配置
eyebrow: 详细配置
lead: 在“设置 → 托盘”配置 macOS 菜单栏文字、4 套布局预设与 14 个实时分析组件（支持 macOS 与 Windows 桌面端）。
---

## 顶部与菜单栏选项

在 **设置 → 托盘**（仅 macOS / Windows 桌面端显示）中配置菜单栏和托盘弹出窗口：

- **实时输出速率（仅 macOS）**：开启后在 macOS 菜单栏实时显示所有活跃流式请求的合并输出速度（`tok/s`）。
- 托盘固定显示 miwu 图标。macOS 可在图标后组合显示实时速率、今日 Token 总量和指定账户的余额或剩余额度。拖动各项左侧的手柄调整显示顺序，也可以选中手柄后用 ↑ ↓ 键移动。可选标准或紧凑样式，关闭全部文字即可只显示图标。
- **右键菜单**：提供打开主窗口（`Open miwu`）、显示用量弹窗（`Show Usage`）与退出应用（`Quit`）。弹出窗口宽度固定为 `368px`，高度随所选模块自动适应（`180–680px`），macOS 上支持原生毛玻璃效果。

## 布局预设与账号筛选

- **4 套一键布局预设**：**极简（Minimal）**、**均衡（Balanced）**、**分析（Analytics）**、**完整布局（Full layout）**，以及 **重置布局** 按钮。
- **账号筛选器**：支持多选指定需要在托盘 **账户余额** 模块中展示的供应商账号。

## 可配置的 14 个托盘组件

每个模块都支持单独勾选启用，并可按模块切换可视化变体样式：

| 模块 ID | 名称 | 说明与可选变体 |
| --- | --- | --- |
| `source-tabs` | **供应商标签（Provider tabs）** | 在弹窗顶部按供应商快速筛选下方统计数据。 |
| `header` | **概览标题（Overview header）** | 展示标题、上次更新时间以及 `24h` / `7d` / `30d` 时间范围切换器。 |
| `live-rate` | **实时流（Live stream）** | 500ms 轮询加事件推送的实时 `tok/s` 波形与活跃流数量。 |
| `account` | **账户余额（Account balance）** | 供应商配额、余额与 Codex 手动重置额度（变体：`bar`、`compact`、`ring`、`arc`、`stacked`），支持手动刷新。 |
| `health-pulse` | **健康脉冲（Health pulse）** | 按时间分桶展示错误与延迟的可用性脉冲条。 |
| `stats` | **核心指标（Key metrics）** | 2×2 汇总 Token、请求数、估算成本与成功率（变体：`cards`、`compact`、`pills`）。 |
| `token-flow` | **Token 趋势（Token flow）** | 可切换 Token / 请求数 / 成本的交互式趋势图（变体：`line`、`area`、`bar`、`sparkline`）。 |
| `request-heatmap` | **请求热区（Request heatmap）** | 按时间维度展示请求量与失败率矩阵。 |
| `model-performance` | **模型表现（Model performance）** | 平均延迟与成本对比气泡象限图。 |
| `route-flow` | **路由流向（Route flow）** | 交互式 `客户端 → 供应商 → 模型` 桑基图。 |
| `activity` | **活跃日历（Activity calendar）** | 30 周 Token 活跃热力图与连续使用记录。 |
| `token-mix` | **Token 构成（Token mix）** | 输入 / 输出 / 缓存 Token 占比（变体：`bars`、`stacked`、`donut`、`pie`）。 |
| `rings` | **环形指标（Circular metrics）** | 成功率与缓存命中率径向仪表（变体：`rings`、`arcs`、`gauges`）。 |
| `model-share` | **模型占比（Model share）** | 按 Token 占比排序的热门模型分布（变体：`bars`、`list`、`donut`、`pie`）。 |

弹窗顶部固定展示 **状态条（Status strip）**，点击 `miwu · <总 Token>` 可快速拉起主窗口，右侧提供刷新指示与退出按钮。
