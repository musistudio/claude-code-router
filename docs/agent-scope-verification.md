# miwu 客户端接入方式核对

本表按 macOS 桌面端列出 103 项适配器的能力。101 项具备双模式入口（包括有条件支持的版本），1 项仅支持修改全局配置，1 项仅支持从 miwu 打开。破折号表示当前适配器禁用该方式。Web 端不提供 Claude Design。

「从 miwu 打开」只在档案目录中生成配置，或传递进程参数、环境变量。缺少隔离服务、数据库未初始化或配置路径不安全时，不回退到全局写入。用户明确选择「修改全局配置」后，本机直接启动的客户端也会受到影响。表内根目录是默认值，操作系统和客户端环境变量可能改变实际位置。

## 验证范围

- UI 测试逐项检查两个入口、禁用原因、档案保存和重新加载。核心测试使用临时目录，覆盖启动参数、文件写入、路径越界、数据库及本地服务。文件型全局配置测试还检查重复应用、保留已有字段和恢复原文件。
- VS Code 和 Kun 使用测试子进程经过网关发出请求，Avibe 与 Shelley 使用本地 Unix 套接字。协议导入、系统凭据和其他外部服务使用测试替身。未逐款安装第三方应用，未在 Windows 或 Linux 实机验证。客户端版本、单实例行为和首次初始化仍需实机确认。
- 对照资料包括 [Magpie 客户端适配](https://github.com/yetone/magpie/tree/ce9dc79de58a776b9de7019cb6b757e76b050253/internal/agent)、[Zed 启动参数](https://zed.dev/docs/reference/cli)、[PI-Desktop 数据目录](https://github.com/vastsa/PI-Desktop/blob/main/crates/host-core/src/main.rs)、[DeepTutor 桌面启动代码](https://github.com/HKUDS/DeepTutor/blob/main/apps/desktop/src/main.mjs)。

## 本轮核对的 3 项

- Antigravity 使用[官方用户级网关配置](https://docs.cloud.google.com/gemini/enterprise/docs/ai-developer-tools/deploy-enterprise-gateway)。macOS 的 agy 1.6.4 已在临时目录通过两次推理测试，使用不同模型和密钥，隔离启动前后共享文件逐字节相同。未实测桌面界面。全局模式面向读取新版配置的 App 和 CLI，管理员策略和已有环境变量可能优先。
- Claude Science 使用[守护进程协议](https://github.com/yetone/magpie/blob/ce9dc79de58a776b9de7019cb6b757e76b050253/internal/agent/claudescience.go)。全局档案保存在 miwu 中，应用时会启动共享守护进程，供外部窗口连接。仅在 miwu 运行且能确认进程归属时生效，退出或停用时会停止该服务。临时进程已验证归属检查、模型发现、转发、密钥更新和停用。未安装真实客户端，仍需确认版本和登录行为。
- [Raycast 官方说明](https://manual.raycast.com/ai/custom-providers)仅列出用户目录下的共享供应商文件。未找到可验证的私有目录参数，继续禁止隔离启动。用临时配置验证了全局路由和拒绝私有写入的逻辑，未运行真实客户端。

以下表格包括这 3 项及先前核对的 6 项。Antigravity 和 Claude Science 在 macOS 上额外限制子进程写入共享配置目录，不限制正常项目文件。测试没有修改实际客户端的全局配置。

## 逐项核对

此前新增的 5 个隔离启动入口仅在满足条件时开放。miwu 使用 sandbox-exec 限制子进程对真实用户目录中档案之外的写入，并保护已知的共享配置路径。不能启动受保护的进程时不重试普通启动。对于 AionUi、Cherry Studio 和 Cindy，miwu 用 lsof 和进程树确认私有数据库归属，再按 PID 发送导入事件。系统可能请求自动化权限，导入仍需在客户端确认。若未收到确认窗口，可退出该私有实例后重试。

在 macOS 上用临时子进程验证了写入拦截、数据库归属与错误处理，用临时 Cocoa 接收进程验证了定向链接，使用模拟上游验证了 Nowledge Mem 的网关请求。未在这五款真实客户端完成端到端验证。

参考 [AionUi 启动逻辑](https://github.com/iOfficeAI/AionUi/blob/HEAD/packages/desktop/src/process/utils/configureChromium.ts)、[Cherry Studio 实例锁](https://github.com/CherryHQ/cherry-studio/blob/HEAD/src/main/core/preboot/singleInstance.ts)、[Nowledge Mem 配置](https://github.com/yetone/magpie/blob/ce9dc79de58a776b9de7019cb6b757e76b050253/internal/agent/nowledgemem.go)、[Cindy 区域目录](https://github.com/yetone/magpie/blob/ce9dc79de58a776b9de7019cb6b757e76b050253/internal/agent/cindy.go)、[Antigravity 企业网关](https://docs.cloud.google.com/gemini/enterprise/docs/ai-developer-tools/connect-enterprise-gateway)和 [Raycast 自定义供应商](https://manual.raycast.com/ai/custom-providers)。

### P0（4）

| 应用 | 从 miwu 打开 | 修改全局配置 | 验证点或限制 |
| --- | --- | --- | --- |
| JetBrains Air | 有条件支持 | 支持 | macOS 通过 JVM user.home、HOME 和独立 OpenCode 配置定位 JetBrains/Air/acp.json，需先退出已有实例。Linux 使用 XDG_CONFIG_HOME，Windows 仍禁用。 |
| AionUi | 有条件支持 | 支持 | macOS 隔离用户目录、临时目录并预置 config 标记，防止旧配置迁移。核对 aionui/aionui-backend.db 归属后定向导入。 |
| Cherry Studio | 有条件支持 | 支持 | macOS 指定独立用户目录，检测到重定向时拒绝启动。核对 Data/cherrystudio.sqlite 归属后定向导入。 |
| Nowledge Mem | 有条件支持 | 支持 | macOS 通过 NMEM_APP_CONFIG_DIR 写入独立 remote_llm.json，使用 magpie 类型和档案专属回环地址。已有实例或 14242 端口占用时拒绝启动，不向共享服务提交配置。 |

### P1（3）

| 应用 | 从 miwu 打开 | 修改全局配置 | 验证点或限制 |
| --- | --- | --- | --- |
| Cindy | 有条件支持 | 支持 | 仅限 macOS 中国版 com.xd.cindycn 的本地数据库模式。国际版会重定向到 CindyGlobal。无法核实 cindy-local-v1.db 归属时不发送导入。 |
| Antigravity | 支持 | 支持 | 独立 HOME 和桌面数据目录。全局模式写入 ~/.gemini/config/config.json，停用时恢复未被其他程序修改的网关和模型设置。 |
| Claude Science | 支持 | 有条件支持 | 私有档案使用独立 HOME 和本地转发。全局模式需要标准安装路径和可由 miwu 启动的共享守护进程，不接管已运行的服务。 |

### P2（2）

| 应用 | 从 miwu 打开 | 修改全局配置 | 验证点或限制 |
| --- | --- | --- | --- |
| Raycast | — | 支持 | 应用监听 ~/.config/raycast/ai/providers.yaml，未确认可在独立实例中重定向。 |
| Claude Design | 支持 | — | 依赖 miwu Desktop 的运行时集成，未找到等效的全局设置。 |

## 前一轮验证说明

下表记录适配器和配置协议的验证结果。Linux 与 Windows 的差异按代码中的平台判断列出，不代表第三方应用已在各系统实机运行。macOS 新增 10 项双模式，Linux 另支持独立版 Air，Windows 尚未启用 OpenPencil、NextAI Translator 的隔离方式和 Dim 全局方式。

- fx 和 Muse Code 在两种模式下均通过了本地网关推理测试。Muse Code 全局档案启用时，本机进程可在 /muse-code/models 查询所选模型名，不能凭此发起推理。
- Dim 使用临时 Unix 套接字模拟协议版本 4，检查重复应用和版本校验。全局模式会添加供应商并改变默认模型，停用后可能仍保留客户端内的供应商记录。
- 使用隔离目录核对了新增的应用配置、IDE 启动环境、Wox 数据库及目录指针。尚需实机确认客户端版本、单实例行为及插件是否已安装。
- 上游对照包括 [OpenPencil 配置路径](https://github.com/ZSeven-W/openpencil/blob/HEAD/crates/op-editor-host-core/src/settings_io.rs)、[NextAI 配置迁移](https://github.com/nextai-translator/nextai-translator/blob/HEAD/src-tauri/src/config.rs)、[Wox 目录优先级](https://github.com/Wox-launcher/Wox/blob/HEAD/wox.core/util/location.go)、[Orca 启动目录](https://github.com/stablyai/orca/blob/HEAD/src/cli/runtime/profile/launch-user-data-path.ts)、[JetBrains 目录配置](https://www.jetbrains.com/help/idea/directories-used-by-the-ide-to-store-settings-caches-plugins-and-logs.html)、[Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam)、[Dim 供应商协议测试](https://github.com/arcships/dim/blob/HEAD/crates/dim-app-server/tests/transport_flow/model_startup.rs)、[AionUi 迁移逻辑](https://github.com/iOfficeAI/AionUi/blob/HEAD/packages/desktop/src/process/utils/initStorage.ts)和 [Cherry Studio 启动目录](https://github.com/CherryHQ/cherry-studio/blob/HEAD/src/main/core/preboot/userDataLocation.ts)。

### 前一轮新增双模式（10）

| 应用 | 从 miwu 打开 | 修改全局配置 | 验证点或限制 |
| --- | --- | --- | --- |
| OpenPencil | 支持 | 支持 | macOS / Linux 的 HOME 和 XDG 配置目录。Windows 无法确认应用会读取独立目录。 |
| NextAI Translator | 支持 | 支持 | macOS / Linux 的独立配置目录。已有实例运行时先退出，Windows 保留禁用。 |
| Wox | 支持 | 支持 | WOX_TEST_DATA_DIR 和 WOX_TEST_USER_DIR 同时指向档案内部，直接访问独立 wox.db，忽略共享目录指针。要求支持这两个变量的版本。 |
| Orca | 支持 | 支持 | 独立 Electron 用户目录、CLAUDE_CONFIG_DIR 和 CODEX_HOME。当前只接入 Claude，不遍历已有账户。 |
| fx | 支持 | 支持 | 全局模式保存到 ~/.fx/settings.json，使用绑定档案的本机网关地址。隔离模式仍使用临时转发服务。 |
| Copilot (JetBrains) | 支持 | 支持 | 独立 JVM 用户目录、IDE 目录与 XDG_CONFIG_HOME 下的 byok.json。隔离环境可能需要另装插件。 |
| Air (JetBrains IDEs) | 支持 | 支持 | 独立 JVM 用户目录和 IDE 配置，使用档案内的 .jetbrains/acp.json。需要可用的 OpenCode 和 Air 插件。 |
| Pi Roam | 支持 | 支持 | 以 server --dir 指定独立实例，只写该目录下的 models.json。 |
| Dim | 支持 | 支持 | 隔离模式指定 DIMCODE_HOME。全局模式需先运行支持协议版本 4 的 Dim 后台服务，使用用户自己的 Unix 套接字。Windows 的管道接口尚未接入。 |
| Muse Code | 支持 | 支持 | 全局模式写入 XDG 配置目录的 muse/settings.json。仅通过本机网关提供所选模型发现，推理使用档案专属地址。 |

## 已有双模式适配（84）

| 应用 | 从 miwu 打开 | 修改全局配置 | 验证点或限制 |
| --- | --- | --- | --- |
| DeepSeek Harness | 支持 | 支持 | 隔离变量 `DSH_HOME` |
| DS Bot | 支持 | 支持 | 隔离变量 `DS_BOT_HOME` |
| AstrBot | 支持 | 支持 | 隔离变量 `ASTRBOT_ROOT`，独立工作目录和 .astrbot 标记 |
| QwenPaw | 支持 | 支持 | 隔离变量 `QWENPAW_WORKING_DIR` |
| Grok App | 支持 | 支持 | 隔离变量 `GROK_APP_HOME` |
| Infinitary | 支持 | 支持 | 隔离变量 `INFINITARY_USER_DATA_DIR`，独立数据库，需在客户端确认 |
| Paseo | 支持 | 支持 | 隔离变量 `PASEO_HOME` |
| Craft Agents | 支持 | 支持 | 隔离变量 `CRAFT_CONFIG_DIR` |
| NewMax | 支持 | 支持 | 隔离变量 `NEWMAX_USER_DATA_DIR`，独立数据库 |
| LiveAgent | 支持 | 支持 | 隔离变量 `LIVEAGENT_HOME` |
| Juggler | 支持 | 支持 | 隔离变量 `JUGGLER_CONFIG_DIR` |
| T3 Code | 支持 | 支持 | 隔离变量 `T3CODE_HOME` |
| OpenMausBot | 支持 | 支持 | 隔离变量 `OMB_DATA_DIR` |
| Avibe | 支持 | 支持 | 隔离变量 `AVIBE_HOME`，档案专用套接字，Windows 使用独立端点 |
| OpenHanako | 支持 | 支持 | 隔离变量 `HANA_HOME`，仅写档案文件，跳过共享服务 |
| Grok CLI | 支持 | 支持 | 全局默认根目录 `~/.grok` |
| Kimi CLI | 支持 | 支持 | 全局默认根目录 `~/.kimi-code` |
| Pi | 支持 | 支持 | 全局默认根目录 `~/.pi/agent` |
| cc-haha | 支持 | 支持 | 全局默认根目录 `~/.claude` |
| Gemini CLI | 支持 | 支持 | 全局默认根目录 `~` |
| Cline | 支持 | 支持 | 全局默认根目录 `~/.cline` |
| Goose | 支持 | 支持 | 全局默认根目录 `~/.config/goose` |
| Mistral Vibe | 支持 | 支持 | 全局默认根目录 `~/.vibe` |
| oh-my-pi | 支持 | 支持 | 全局默认根目录 `~/.omp/agent` |
| MiMo Code | 支持 | 支持 | 全局默认根目录 `~/.config/mimocode` |
| DevEco Code | 支持 | 支持 | 全局默认根目录 `~/.config/deveco` |
| StepCode | 支持 | 支持 | 全局默认根目录 `~/.stepcode` |
| MothX | 支持 | 支持 | 全局默认根目录 `~/.mothx` |
| PenguinHarness | 支持 | 支持 | 全局默认根目录 `~/.penguin/data` |
| OmO | 支持 | 支持 | 全局默认根目录 `~/.omo/agent` |
| Prime Agent | 支持 | 支持 | 全局默认根目录 `~/.prime/agent` |
| mu | 支持 | 支持 | 全局默认根目录 `~/.mu/agent` |
| Feynman | 支持 | 支持 | 全局默认根目录 `~` |
| Qoder | 支持 | 支持 | 全局默认根目录 `~/.qoder` |
| Qoder CN | 支持 | 支持 | 全局默认根目录 `~/.qoder-cn` |
| Kigi | 支持 | 支持 | 全局默认根目录 `~/.kigi` |
| miniQ | 支持 | 支持 | 全局默认根目录 `~/.local/share/miniq` |
| Paimon | 支持 | 支持 | 全局默认根目录 `~/.config/paimon` |
| CodeBuddy | 支持 | 支持 | 全局默认根目录 `~/.codebuddy` |
| jcode | 支持 | 支持 | 全局默认根目录 `~/.jcode` |
| Bub | 支持 | 支持 | 全局默认根目录 `~/.bub` |
| MiniMax Code | 支持 | 支持 | 全局默认根目录 `~/.minimax` |
| Snow CLI | 支持 | 支持 | 全局默认根目录 `~/.snow` |
| Mister Morph | 支持 | 支持 | 全局默认根目录 `~/.morph` |
| AtomCode | 支持 | 支持 | 全局默认根目录 `~/.atomcode` |
| Ante | 支持 | 支持 | 全局默认根目录 `~/.ante` |
| Reasonix Studio | 支持 | 支持 | 全局默认根目录 `~/.reasonix` |
| Claude Desktop | 支持 | 支持 | 独立应用数据目录，全局模式与 Claude Code 的 App 入口共用配置 |
| Zed | 支持 | 支持 | 隔离变量 `HOME`，独立数据目录和进程密钥 |
| GitHub Copilot | 支持 | 支持 | 隔离变量 `COPILOT_HOME`，独立数据库 |
| OpenChamber | 支持 | 支持 | 隔离变量 `OPENCHAMBER_DATA_DIR` |
| Aside | 支持 | 支持 | 隔离变量 `HOME` |
| DSH Desktop | 支持 | 支持 | 隔离变量 `DSH_HOME` |
| Command Code | 支持 | 支持 | 隔离变量 `HOME` |
| oi | 支持 | 支持 | 隔离变量 `XDG_CONFIG_HOME` |
| Empryo | 支持 | 支持 | 隔离变量 `HOME` |
| WorkBuddy AI | 支持 | 支持 | 隔离变量 `HOME` |
| Pencil | 支持 | 支持 | 隔离变量 `HOME` |
| OpenBot | 支持 | 支持 | 隔离变量 `HOME` |
| Tuanjie Cowork | 支持 | 支持 | 隔离变量 `HOME` |
| PI-Desktop | 支持 | 支持 | 隔离变量 `PI_DESKTOP_DATA_DIR`，独立 SQLite 数据库和凭据目录 |
| DeepTutor | 支持 | 支持 | 隔离变量 `OPEN_DEEPTUTOR_TEST_HOME` |
| Kiro Crew | 支持 | 支持 | 隔离变量 `KIROCREW_HOME` |
| Kun | 支持 | 支持 | 隔离变量 `KUN_DATA_DIR`，仅连接档案内 runtime.json 指定的本机服务 |
| Open Code Review | 支持 | 支持 | 隔离变量 `HOME` |
| Shelley | 支持 | 支持 | 隔离变量 `XDG_CONFIG_HOME`，档案专用 Unix 套接字 |
| Claude Code | 支持 | 支持 | 独立档案目录与原生全局配置 |
| Codex | 支持 | 支持 | 独立档案目录与原生全局配置 |
| Kilo CLI | 支持 | 支持 | 独立档案目录与原生全局配置 |
| OpenCode | 支持 | 支持 | 独立档案目录与原生全局配置 |
| Workbuddy | 支持 | 支持 | 独立档案目录与原生全局配置 |
| ZCode | 支持 | 支持 | 独立档案目录与原生全局配置 |
| Qwen Code | 支持 | 支持 | 全局默认根目录 `~/.qwen` |
| Copilot CLI | 支持 | 支持 | 全局默认根目录 `~/.copilot` |
| Droid | 支持 | 支持 | 全局默认根目录 `~` |
| OpenClaw | 支持 | 支持 | 全局默认根目录 `~/.openclaw` |
| Hermes Agent | 支持 | 支持 | 全局默认根目录 `~/.hermes` |
| Crush | 支持 | 支持 | 全局默认根目录 `~/.config` |
| nanobot | 支持 | 支持 | 全局默认根目录 `~/.nanobot` |
| Cursor Private Inference | 支持 | 支持 | 独立编辑器数据目录 |
| VS Code Chat | 支持 | 支持 | 独立编辑器数据目录 |
| VS Code Insiders | 支持 | 支持 | 独立编辑器数据目录 |
| VSCodium Chat | 支持 | 支持 | 独立编辑器数据目录 |
| Zoo Code | 支持 | 支持 | 独立编辑器数据目录 |
