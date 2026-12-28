# miwu 配置方案与可信应用

在 **工作台 → 配置 → 配置方案（Recipes）** 选择内置方案、打开本地 JSON 或粘贴兼容的 `miwu://recipe` 供应商链接。检查方案后，把模型或内部工具绑定到本机已有资源。预览显示新增项、全局降级策略变更、风险提示和解析后的配置。路由可先用样例请求模拟。确认后才保存。

## 能力边界

| 入口 | 能做什么 | 使用前要确认的事 |
| --- | --- | --- |
| 供应商 `provider` | 添加公开 HTTPS 端点、协议、模型、价格、能力、有限参数及用量映射 | 端点、账号查询路径与供应商身份。导入后在本机配置凭据 |
| 路由 `routing` | 追加条件或模型前缀规则、限定的请求体改写、规则级或全局降级 | 规则顺序、费用及备用模型。显式声明全局降级时会替换原策略 |
| 虚拟模型 `virtual-model` | 声明 Fusion 别名、基础模型、指令、工具和执行模式 | 完整指令与内部工具列表。内部工具需要 `tool_loop`，可能对本机或外部系统产生影响 |
| 档案 `profile` | 组合供应商、虚拟模型、档案路由和模型集合 | 仅创建 miwu 范围档案，组合中的供应商和虚拟模型在同一 miwu 配置中可见。不会主动改写客户端全局设置 |
| 可信应用 `application-v1` | 独立进程、本机页面、可选键值存储及按模型授权的网关调用 | 只有信任代码来源后才安装。第三方代码仍有风险 |

凭据、上游协议处理、鉴权、计量、路由执行、重试、工具调用和写入配置由 miwu 管理。方案无法添加脚本、进程、环境变量、插件、MCP 服务定义或任意鉴权头。原有本地路由脚本、兼容插件仍可运行。导出路由时遇到脚本会拒绝，可单独导出普通规则。

## 使用 CLI

命令成功时输出 JSON。先用 `miwu capabilities` 查到实际可用的模型，把示例里的 `Local/one` 换成该模型。在仓库根目录使用 [路由示例](../examples/recipes/coding.json) 和 [组合档案示例](../examples/recipes/codex-review.json)。

```sh
miwu capabilities
miwu schema
miwu recipe catalog
miwu recipe inspect examples/recipes/coding.json
miwu recipe validate examples/recipes/codex-review.json --bind primary=Local/one
miwu recipe preview examples/recipes/coding.json --bind primary=Local/one
miwu config diff examples/recipes/coding.json --bind primary=Local/one

echo '{"model":"coding-demo","messages":[]}' | miwu routing explain - \
  --recipe examples/recipes/coding.json --bind primary=Local/one
```

`config diff` 与 `recipe preview` 返回相同结果。核对内容后将下方的 `PREVIEW_TOKEN` 换成预览的 `token`。该值关联当前设置与解析后的方案。配置或绑定变更后须重新预览。

```sh
miwu recipe apply examples/recipes/coding.json --bind primary=Local/one --token PREVIEW_TOKEN
miwu recipe export routing coding-alias > coding-export.json
echo '{"model":"coding-demo","messages":[]}' | miwu routing simulate -
miwu capabilities
miwu config rollback --token UNDO_REVISION
```

撤销时将 `UNDO_REVISION` 换成 `capabilities.undo`。只保留最近一次方案应用的撤销记录。托盘和概览布局、主题与网关密钥可以独立修改，撤销时保留它们的最新值。其他配置变更会使记录失效。撤销只恢复设置，无法撤销已发出的请求、费用或工具副作用。桌面端与 Web 端在保存后尝试更新网关，应用失败时恢复配置。直接使用 CLI 保存或撤销后，已运行的独立网关需重启才能读取新设置。

`routing simulate` 和 `routing explain` 默认模拟发往 `POST /v1/messages` 的 JSON 请求。可用 `--path` 指定 `/v1/responses`、`/v1/chat/completions` 或包含模型名的 Gemini 路径，用 `--profile` 指定已启用的档案 ID。模拟会应用档案的模型访问限制，返回模型、原因、预期尝试顺序和跳过的脚本。`explain` 另含步骤、诊断与降级配置。模拟使用 miwu 路由决策逻辑，不请求上游。真实路由若依赖脚本、插件、会话或实时响应，结果可能不同。

## 编写与发布方案

- 格式见 `miwu schema` 和 [内置目录](../packages/core/src/recipes/registry.json)。文档含 `schemaVersion: 1`、`kind`、`id`、`name`、`version` 和 `spec`。允许可选的 `description` 与 `inputs`。本地单份方案最多 512 KiB。
- `inputs` 的类型为 `model` 或 `tool`。只在目标模型、基础模型、备用模型、档案模型、模型改写值和内部工具名等引用位置使用整个占位符，如 `${primary}`。不在 URL、指令或任意字符串中插值。
- 账号查询支持 `standard`、`http-json` 和 `local-estimate`。远程端点与供应商同源。保存前检查公网地址与凭据目标。MCP 工具在确认应用时查询本机已配置的服务，缺失或重名会阻止应用。
- 同名供应商、重复的路由或档案 ID、冲突的虚拟模型匹配项会被拒绝。导出使用允许字段和引用占位符。分享前请复核说明、模型名称、指令、URL 路径及自定义文本，其中仍可能含有敏感信息。
- 默认只使用随程序发布的目录。需要额外目录时，在启动 miwu 前配置 `MIWU_RECIPE_CATALOG_URL`，指向公开 HTTPS 的 JSON 数组，最多 128 项、128 KiB。重复 ID、格式无效或下载失败时回到内置目录。目录内容不会自动应用。

## 开发与安装应用

在桌面端进入 **高级 → 扩展 → 安装**，展开 **开发者选项**，选择 [计数器示例目录](../examples/applications/counter)。核对权限后安装，启动网关并从应用列表打开。示例只在本机保存计数。

应用提供 `plugin.json` 和单文件 ESM，设置 `runtime` 为 `application-v1`。入口默认导出 [ApplicationHandler](../packages/core/src/plugins/application.ts)，收到 `{ method, path, body }` 与上下文，返回 `{ type, body }`，其中 `type` 可用 `html`、`text` 或 `json`，`body` 为字符串。页面请使用相对路径。入口需支持 Node 的权限模式。

- 必需权限为 `trusted-code`、`apps` 和 `http-backends`。可选 `sqlite-store` 提供按应用 ID 分开的 `storage.get(key)` 和 `storage.set(key, value)`。应用更新后继续使用同一份数据。
- 默认无网关授权。在应用设置选择专用网关密钥和可请求的模型后，可调用 `gateway.chat(model, messages)`。密钥保留在宿主。授权限制的是请求的模型名，实际转发继续遵循本机路由、降级和密钥限制。清空授权即可撤回。
- 独立进程和 Node 权限用于限制访问与故障影响，无法隔离所有恶意行为。旧版插件在宿主进程中运行，权限声明约束 miwu 接口注册，不能限制所有系统调用。仅运行自己信任的代码。
- 远程市场使用 `MIWU_PLUGIN_MARKETPLACE_URL` 或项目默认地址。可执行模块及可下载依赖均需 SHA-256，启动前再次比对。摘要只能验证文件是否与目录一致，无法证明作者身份。更新需手动选择同 ID 的新构建并确认权限，可回退到本机保留的上一版。两种操作都会清除网关授权。回退不迁移应用数据，也不会自动删除独立依赖。
- 市场可在顶层 `revokedSha256` 数组撤回指定摘要。刷新目录后，后续加载会拦截撤回版本。不会远程终止已运行的进程。未固定摘要的本地代码不受目录撤回控制。
