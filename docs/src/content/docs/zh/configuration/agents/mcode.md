---
title: MiniMax Code 接入与配置
pageTitle: MiniMax Code
eyebrow: 详细配置
lead: "把 MiniMax Code 接入 CCR。MiniMax Code 仅支持 CLI，且始终限定为从 CCR 打开的会话。"
---

## 适用场景

MiniMax Code（`mcode`）是 MiniMax 的编码 Agent。在 CCR 中它 **仅支持 CLI**，且始终使用 **仅从 CCR 打开时生效**。

当你想让 MiniMax Code 走任意 CCR 供应商或 Fusion 模型、暴露多个可切换模型，或运行独立的 MiniMax Code 会话时，使用本页。

> 第一次使用 CCR？请先接入供应商和模型。参见[接入供应商](/guides/provider/)与 [Agent 配置总览](/configuration/profiles/)。

## 前置条件

1. CCR Desktop 正在运行，且已配置至少一个供应商与模型。
2. 已安装 MiniMax Code（`npm install -g @minimax-ai/code`，`PATH` 中可用 `mcode`）。
3. 进入 **Agent 配置**，点击 **添加配置**。

不需要登录 MiniMax。CCR 会为该配置提供独立的 MiniMax Code 数据目录，不会读取或修改你自己的 `~/.minimax`。

## 创建配置

1. 在 **Agent 配置** 点击 **添加配置**，选择 **MiniMax Code**。
2. 填写 **配置名称**（例如 `MiniMax Code - Work`）。
3. 选择 **MiniMax Code 模型**（默认模型）以及一个或多个 **可用模型**。
4. 高级环境设置通常留空，只有本机环境有特殊要求时才填写。
5. **保存**，然后复制并运行配置卡片上的命令。

## 配置项详解

MiniMax Code 固定为 **仅从 CCR 打开时生效** 和 **仅 CLI**，这两项不可编辑。可配置的字段为：

| 字段 | 如何配置 | 效果 |
| --- | --- | --- |
| Agent | 选择 **MiniMax Code** | 在 CCR 中创建 MiniMax Code 启动入口。 |
| 配置名称 | 自由文本，例如 `MiniMax Code - Work` | 标识该配置。桌面端命令使用 `ccr-app "<名称>"`，CLI 命令使用 `ccr "<名称>"`。 |
| 启用 | 开关 | 关闭的配置不会被应用，也不会出现在启动入口。 |
| MiniMax Code 模型 | 供应商模型或 Fusion 模型 | 默认模型，至少需要一个。 |
| 可用模型 | 一个或多个供应商/Fusion 模型 | MiniMax Code `/model` 菜单里可切换的模型。默认模型始终包含在内。 |
| 环境变量 | 键值对 | 可选高级设置，例如用 `CCR_MCODE_BIN` 指定某个 `mcode` 可执行文件；普通使用保持为空。 |

## 打开与使用

运行配置卡片复制出的 CLI 命令：

```text
ccr "MiniMax Code - Work"
```

`--` 之后的参数会传给 `mcode`，例如 `ccr "MiniMax Code - Work" -- exec "hello"`。

进入 MiniMax Code 后，使用 `/model` 在默认模型与可用模型之间切换。每一次选择都仍经过 CCR 的供应商、路由与 Fusion。

## 多实例

需要不同默认模型或模型集合时，创建多个 MiniMax Code 配置即可。每个配置都有独立的数据目录。

## 验证

1. 运行配置卡片复制的 `ccr` 命令。
2. 在 MiniMax Code 中发送一条消息，确认能正常回复。
3. 打开 CCR 的 **请求日志**，确认请求经过了网关。
4. 运行 `/model`，确认默认模型与可用模型均出现。

## 常见问题

- **`/model` 为空或缺模型**：至少添加一个 **可用模型**（默认模型计入）；确认 CCR 中已配置供应商与模型。
- **配置无法保存**：MiniMax Code 要求同时有默认模型和至少一个可用模型。
- **找不到 `mcode`**：确认 MiniMax Code 已安装，并且启动 CCR 的同一 shell 环境可以找到它，或设置 `CCR_MCODE_BIN`。
