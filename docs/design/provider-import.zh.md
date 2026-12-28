# 从 CC Switch 和 Magpie 迁移供应商

## 迁移边界

用户选择来源，预览即将写入的供应商，再确认一批新增操作。导入完成后，源应用仍可独立使用。miwu 不监听源文件，不改写 Agent 的全局配置，也不把来源中的当前供应商自动设成某个 Agent 的默认模型。

首版只处理能明确对应到地址、协议和静态 API Key 的连接。模型可为空，此时面板提醒用户导入后刷新或添加模型。OAuth 会话、代理占位凭据、密码管理器引用、脚本、MCP、用量查询和路由策略不参与迁移。遇到 Magpie 加密备份时，提示先用 Magpie 恢复，再选择本机的 `providers.json`。

## 两个入口共用导入计划

1. **读取**。桌面端在新增供应商面板中选择来源，主进程读取默认文件或通过系统文件对话框取得路径。CLI 使用 `miwu scan --from cc-switch|magpie`，可传 `--file`。普通本机发现和浏览器管理端均不读取这两个来源。
2. **转换**。来源适配器只交付名称、模型列表、协议端点与可用密钥。解析单条配置失败时保留其他可用条目。整份文件无法解析时停止，错误信息不包含输入内容。
3. **预览**。`planProviderImport` 以当前配置为基准，生成最终名称、端点、模型、密钥数量及候选 ID，另列重复和不可用的条目数。此时不请求上游，不保存供应商。桌面主进程仅保留本次预览的来源、路径和候选 ID 集合。
4. **确认**。桌面主进程重新读取文件和现有供应商，用包含实际密钥的候选内容重新计算 ID。选项不在上次预览中、已变更或重复时拒绝整批。只有通过核对的条目才携带密钥进入保存流程。CLI 的 `--id` 可指定预览过的条目，直接使用 `--import` 则导入执行当时全部新条目，`--dry-run` 始终只预览。
5. **保存**。调用现有配置保存入口，整批只写一次，沿用配置版本冲突检查。已有默认供应商保持不变，未设置时沿用快速接入逻辑取首项。

## 格式与冲突处理

| 场景 | 处理 |
| --- | --- |
| [CC Switch 数据库](https://github.com/farion1231/cc-switch/blob/main/src-tauri/src/database/schema.rs) | 只读打开 `~/.cc-switch/cc-switch.db`，读取 `providers` 表。数据库不存在时尝试同目录旧版 `config.json`。对 [SQL 导出](https://github.com/farion1231/cc-switch/blob/main/src-tauri/src/database/backup.rs) 仅提取带列名的供应商 INSERT 字面量，不执行文件中的 SQL。 |
| [CC Switch 供应商](https://github.com/farion1231/cc-switch/blob/main/src-tauri/src/provider.rs) | Claude 读取 env 和元数据中的协议、认证字段。Codex 解析 TOML，使用当前 model_provider 指向的表或顶层字段，不从其他表拼接地址与凭据。Gemini 读取 Google 环境配置，OpenCode 类配置读取 options 与模型表。 |
| [Magpie 供应商](https://github.com/yetone/magpie/blob/main/internal/provider/provider.go) | 读取 `providers.json` 的 `providers` 数组，按 chat、responses、anthropic、gemini 保留独立端点。对每个[密钥](https://github.com/yetone/magpie/blob/main/internal/provider/keys.go)先应用协议限制，再把可用端点完全相同的密钥组成池。跳过停用项和需要单独区域端点的密钥。 |
| 地址、协议与密钥都相同 | 跳过已保存的连接，包括密钥池中的连接。同一批新导入的单端点单密钥卡片取模型并集。不会给已有连接追加模型或替换密钥。 |
| 同名但连接不同 | 忽略名称大小写比较，依次追加数字后缀。用户在确认前可以看到最终名称。 |

## 验证

核心测试使用临时 SQLite、SQL、JSON 和 TOML 样本，验证只读访问、错误隔离、协议限制、模型合并、凭据脱敏、变更检测和重复导入。CLI 集成测试验证单项和批量保存以及现有路由、档案保持不变。桌面测试还需检查选择文件后取消、空列表、空模型、部分勾选和配置保存失败的反馈。
