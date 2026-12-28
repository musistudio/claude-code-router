---
title: Config database location
pageTitle: Config database location
eyebrow: Detailed configuration
lead: Locate the SQLite configuration database maintained by the miwu desktop app.
---

## Default locations

- **Configuration database (settings, client API keys, and recipe undo state)**:
  - macOS / Linux: `~/.claude-code-router/config.sqlite`
  - Windows: `%APPDATA%\claude-code-router\config.sqlite`
  - Docker: `/data/.claude-code-router/config.sqlite` (`HOME=/data`; persist the entire `/data` directory)
- **Runtime databases** (under `<configDir>/app-data/`, or directly in `<configDir>` on Windows):
  - `usage.sqlite`: usage and billing records written directly by the native RestAI gateway
  - `request-logs.sqlite` & `request-log-bodies/`: request logs and sidecar files for payloads over 160 KiB
  - `context-archive.sqlite`: Agent session context archive (30-day default retention)

## Applying changes

miwu stores authoritative runtime configuration in SQLite. Legacy `config.json` or `api-keys.sqlite` files are imported once, archived in `legacy_storage_backups`, and ignored afterward; editing `config.json` after migration has no effect.

Update settings through the UI or export backups from **Settings → General → Export data**. Never edit `config.sqlite` while miwu is running; SQLite also manages `config.sqlite-wal` and `config.sqlite-shm` alongside it.

### Concurrent saves

Configuration reads include `configRevision`. Preserve it when saving a full configuration through the management RPC. If another window or process has changed settings, saving returns a conflict (HTTP 409 for the web RPC). Reload the current configuration and reapply the edit. Theme and gateway API keys have dedicated save operations and are preserved by full settings saves. The revision is a concurrency token, not persisted configuration content.
