---
title: 配置数据库位置
pageTitle: 配置数据库位置
eyebrow: 详细配置
lead: 找到 miwu 桌面 App 默认维护的 SQLite 配置数据库。
---

## 默认位置

- **配置数据库（含客户端 API KEY 与配置方案撤销点）**：
  - macOS / Linux：`~/.claude-code-router/config.sqlite`
  - Windows：`%APPDATA%\claude-code-router\config.sqlite`
  - Docker：`/data/.claude-code-router/config.sqlite`（`HOME=/data`，请持久化挂载整个 `/data` 目录）
- **运行期数据数据库**（位于 `<配置目录>/app-data/`，Windows 位于同目录）：
  - `usage.sqlite`：用量与计费统计（由原生 RestAI 网关写入）
  - `request-logs.sqlite` 与 `request-log-bodies/`：请求日志及超过 160 KiB 的侧车正文文件
  - `context-archive.sqlite`：Agent 会话上下文归档（默认保留 30 天）

## 生效方式

miwu 的权威运行配置存储在 SQLite 中。旧版 `config.json` 或 `api-keys.sqlite` 只会在首次迁移时读取一次并归档备份到 `legacy_storage_backups`，迁移完成后继续编辑 `config.json` 不会影响当前配置。

建议通过工作台修改配置，或在 **设置 → 通用 → 导出数据** 导出完整备份。不要在 miwu 运行时直接编辑 `config.sqlite`；SQLite 还会维护同目录的 `config.sqlite-wal` 和 `config.sqlite-shm` 辅助文件。

### 并发保存

配置读取结果包含 `configRevision`。通过管理 RPC 保存完整配置时，必须保留该版本值；其他窗口或进程已更新配置时，保存会返回冲突（Web RPC 为 HTTP 409），避免旧快照覆盖新设置。重新加载最新配置后再应用修改。主题和网关 API Key 使用各自的保存接口，完整设置保存不会覆盖它们。`configRevision` 是并发校验字段，不写入配置内容。
