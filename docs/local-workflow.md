# 本地接入、诊断与构建

## 接入第一个 Agent

打开左侧 **工作台 → 配置** 添加供应商。粘贴 API Key、cURL、JSON、环境变量或 `miwu://recipe` 链接会自动生成草稿。确认目标地址后再刷新模型或测试。真实推理测试会把测试内容发给目标供应商，可能计费。切换预设时，请重新检查密钥和自定义请求头。

在 **工作台 → 配置** 的 **Agents** 列点击档案打开右侧 **Agent 检查器**，选择模型与档案作用范围（也可在五列画布直接拖拽连线）。在 miwu 内启动的隔离档案与全局默认档案影响的客户端不同。全局设置预览列出主要客户端配置文件，不包含运行时文件与备份。点击顶部标题栏 **启动服务** 后，在 **工作台 → 诊断 → 请求** 开启记录，再从 Agent 发送实际请求。核对命中的模型、耗时和状态，确认该 Agent 确实经过网关。

API KEY 与扩展分别位于左侧 **高级 → API KEY** 与 **高级 → 扩展**；通用设置、日志采集、ToolHub、Bot 管理（需 `agentclaw` 构建）和托盘位于顶部 **设置**（`⌘,` / `Ctrl+,`）。在浏览器中查找本地服务或从 Agent 导入配置，操作对象是网关所在主机。环境与工具凭据扫描只在桌面端和命令行提供。

## 命令行接入

```sh
miwu scan
miwu scan --credentials
printf '%s' "$MODEL_API_KEY" | miwu add --url https://relay.example.org/v1 --name Work --model one --protocol openai_responses --stdin
```

将示例地址和模型换成实际值，预先设置 `MODEL_API_KEY`。`miwu scan` 仅检查本地模型服务。`--credentials` 单独查找环境、Shell 和工具配置中的凭据，输出密钥掩码。两种扫描均需显式加上 `--import` 才会批量导入当前发现的候选。`miwu import-curl` 仍可使用。

## 修改与恢复

- 新安装预置的 Claude Code 和 Codex 都使用隔离档案。从 miwu 启动对应客户端即可使用。需要从终端直接启动时也走网关，可单独将该客户端改为全局默认。升级保留已有档案的范围。桌面正常退出时，miwu 按字段恢复接管的 Claude Code 设置，保留用户随后做的修改。
- 使用 `miwu routing explain --history-id 17` 预演历史请求时，将 `17` 换成实际日志 ID。预演需要完整请求体，会带入可用的分流请求头，并过滤认证信息、内部控制头和已脱敏值。预演使用当前配置，无法还原当时的调度状态。
- 在 **工作台 → 配置 → 路由预演** 选择协议、档案和样例请求。也可以运行 `miwu routing explain request.json --path /v1/responses --profile my-profile`，将 `my-profile` 换成已启用档案的 ID。省略 `--profile` 时按无档案请求预演。脚本和插件不会运行，不请求上游。预演给出备用目标和重试等待上限，实际耗时还包括上游处理与网络传输。
- 停用或删除供应商前，检查受影响的档案、规则、备用链和工具。为仍被使用的模型指定替代目标，确认后一起保存。改绑可能把后续请求发送给其他供应商。
- 同一窗口可用「撤销上次编辑」恢复最近一次符合条件的普通路由编辑。调整托盘或概览布局、切换主题、更新网关密钥都会保留撤销机会，撤销时保留这些最新设置。其他配置变更或重新加载窗口会使普通撤销失效。已发送的请求、费用、工具操作及手动修改的外部文件不在撤销范围内。[配置方案](recipes.md)有独立的预览和撤销记录。
- 新配置默认开启请求日志与会话分析，关闭正文采集。在设置中关闭请求日志后，首页会隐藏「诊断」菜单。需要排查内容时可临时选择只采集错误正文或全部正文，排查完成后手动关闭。切换采集范围不会清理历史数据。

## 构建选项

在仓库根目录安装开发依赖，按项目原有流程准备原生网关。以下命令构建运行资源。

```sh
npm run build:assets
npm run build:full
MIWU_FEATURES=agentclaw,browser-tools npm run build:assets
```

| 选项 | 增加的内容 |
| --- | --- |
| 默认留空 | 本地网关、Agent 接入、路由、诊断、配置方案与扩展管理 |
| `agentclaw` | Bot SDK、IM 工作进程、扫码和接力 |
| `browser-tools` | 浏览器自动化 MCP 与 Chrome 登录态导入 |
| `product-apps` | 内置 Claude Design 和 Claude Ship |
| `all` | 以上全部可选功能 |

`MIWU_FEATURES` 在构建时生效。生成安装包或运行 `npm pack` 会重新构建资源，请在该命令的环境中设置同一变量，例如 `MIWU_FEATURES=all npm run build:app:mac:local`。本地已有模型和 Claude 设置目录数据时，可用 `npm run build:assets -- --use-local-catalogs` 复用本地数据。

精简构建保留已有可选配置和手动安装的扩展，也保留登录、余额查询、搜索和插件窗口共用的浏览器宿主。需要恢复内置功能时，使用包含对应选项的构建。开发环境安装的依赖可能仍含 SDK，精简版运行产物不携带该 SDK。
