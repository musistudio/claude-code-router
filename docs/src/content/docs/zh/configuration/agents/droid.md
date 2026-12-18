---
title: Droid CLI / Factory 接入与配置
pageTitle: Droid CLI / Factory
eyebrow: 详细配置
lead: "将 Droid CLI（Factory）接入 CCR。Droid 只支持 CLI；系统默认作用范围还会把 CCR 模型写入 Factory 桌面端。"
---

## 适用场景

Droid CLI 是 Factory 的命令行编码 Agent，从设置文件读取自定义模型。在 CCR 中它只支持 **CLI**。

- **仅从 CCR 打开时生效** 会生成 CCR 管理的设置文件，并通过 `droid --settings <file>` 启动 Droid。
- **系统默认** 会把 CCR 模型合并进 `~/.factory/settings.json`，这样 Factory 桌面端和直接启动的 `droid` 也能看到这些模型。用户已有的模型条目、偏好设置和 `trustedFolders` 会保留；关闭配置时只移除 CCR 写入的条目，并恢复之前的默认模型。

使用本页可将 Droid CLI 或 Factory 桌面端接入任意 CCR 供应商或 Fusion 模型。

> 初次使用 CCR？请先添加供应商和模型。参见[接入供应商](/guides/provider/)与 [Agent 配置总览](/configuration/profiles/)。

## 前置条件

1. CCR Desktop 正在运行，并且至少配置了一个可用的供应商 + 模型。
2. 已安装 Droid CLI（`PATH` 中可执行 `droid`）。
3. 打开 **Agent 配置**，点击 **添加配置**。

## 创建配置

1. 在 **Agent 配置** 中点击 **添加配置**，选择 **Droid CLI / Factory**。
2. 输入 **配置名称**（例如 `Droid - Work`）。
3. 选择 **作用范围**：**仅从 CCR 打开时生效** 或 **系统默认**。
4. 选择 **Droid 模型**，并按需裁剪 **允许模型列表**。
5. 除非本地环境有特殊需求，否则无需填写高级环境变量。
6. 点击 **保存**，然后复制并运行配置卡片上的命令。

## 配置字段

Droid 固定为 **仅 CLI**，入口模式不可编辑。可配置字段如下：

| 字段 | 设置方式 | 效果 |
| --- | --- | --- |
| Agent | 选择 **Droid CLI / Factory** | 在 CCR 中创建 Droid 启动配置。 |
| 配置名称 | 自由文本，例如 `Droid - Work` | 标识该配置。CLI 命令使用 `ccr "<名称>"`。 |
| 启用 | 开关 | 禁用后不应用该配置，也不提供启动入口。 |
| 作用范围 | `仅从 CCR 打开时生效` / `系统默认` | `仅从 CCR 打开时生效` 使用通过 `--settings` 传入的 CCR 设置文件；`系统默认` 将 CCR 模型合并进 `~/.factory/settings.json`，禁用时自动还原。每个 Agent 只允许一个启用的系统默认配置。 |
| Droid 模型 | 供应商模型或 Fusion 模型 | Droid 使用的默认模型。 |
| 允许模型列表 | 一个或多个供应商或 Fusion 模型 | 写入 Droid 自定义模型列表的模型；留空表示写入该配置允许的全部 CCR 模型。 |
| 设置文件 | 路径，默认 `~/.factory/settings.json` | 系统默认作用范围写入的目标文件。 |
| 环境变量 | 键值行 | 可选高级覆盖项（例如 `CCR_DROID_BIN`）；常规使用留空即可。 |

每个配置都会分配独立的 CCR API Key。CCR 会把 Key 和允许的模型写入设置文件（`customModels`，条目的 `id` 以 `custom:ccr-` 开头），并使用 CCR 网关地址、Bearer 认证以及 CCR 中模型元数据的上下文与输出上限。

## 打开与使用

配置卡片上的 CLI 命令：

```text
ccr "Droid - Work"
```

包装脚本会执行 `droid --settings <设置文件>` 并透传额外参数，因此 `droid exec` 也可以使用：

```text
ccr "Droid - Work" exec -m <模型 ID> "总结这个仓库"
```

交互式 `droid` 1.35 从生成的设置文件读取默认模型；在 Droid 中可用 `/model` 在 CCR 模型之间切换。作用范围为 **系统默认** 时，Factory 桌面端会通过 `~/.factory/settings.json` 获得同样的模型。

## 多实例

需要不同默认模型或允许模型列表时，创建多个 Droid 配置即可。

## 验证

1. 运行 `ccr "Droid - Work"` 或配置卡片上复制的命令。
2. 在 Droid 中发送一条消息，确认能够回复。
3. 在 CCR 的 **请求日志** 中确认请求经过网关。
4. 在 Droid 中运行 `/model`，确认可以看到 CCR 模型。

## 常见问题

- **请求绕过 CCR：** 确认配置处于 **启用** 状态，并且是通过 CCR 配置命令启动的；只有作用范围为 **系统默认** 时，直接启动的 Droid 才会受影响。
- **找不到 `droid`：** 确认已安装 Droid CLI，并且与启动 CCR Desktop 使用相同的 shell 环境。
- **系统默认文件不是合法 JSON：** 修复或删除 `~/.factory/settings.json` 后重新保存配置；CCR 不会覆盖无效文件。
- **模型选择器过长：** 通过 **允许模型列表** 只保留常用模型。
