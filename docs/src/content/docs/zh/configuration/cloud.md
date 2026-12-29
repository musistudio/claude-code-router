---
title: miwu Cloud
pageTitle: miwu Cloud
eyebrow: 详细配置
lead: 通过 miwu Cloud 接入托管云模型、使用 AES-256-GCM 端到端加密在多台可信设备间同步配置，并通过个人设备组网将本机直连模型安全共享给其他设备。
---

## 服务地址与会话共享

miwu 桌面端与 `miwu cloud` CLI 在同一配置目录下共享 Cloud 服务地址（`cloud/server.json`）、登录会话、同步游标和加密格式。

- **配置服务地址**：
  - 查看当前地址：`miwu cloud server`
  - 指向自建部署（仅接受 HTTPS 或回环 HTTP Origin）：`miwu cloud server https://your-host.example`
  - 恢复打包默认地址：`miwu cloud server --default`
  - 临时覆盖：启动前设置环境变量 `MIWU_CLOUD_URL`（优先级高于 `cloud/server.json`；桌面端、CLI 和 Docker 默认使用 `https://usemiwu.dev`，正式构建可通过 `MIWU_CLOUD_RELEASE_URL` 注入官方 HTTPS 地址）。

## 登录、双因素认证与设备管理

### 桌面端登录

点击侧栏底部（或折叠后的右上角）头像按钮打开 **miwu Cloud**：

- 桌面端支持 **GitHub** 与 **Google** OAuth 登录（在系统浏览器完成授权后返回 miwu）。
- 若账号开启双因素认证（2FA），输入 6 位动态口令或一次性恢复码后才会保存会话并绑定设备。
- 登录成功后，点击右上角 **账户** 可查看邮箱、服务地址、总余额/冻结余额、已绑定设备列表与模型密钥列表。

### CLI 登录与设备下线

```sh
# 浏览器 OAuth 登录（可指定 github 或 google；加 --no-browser 手动打开链接）
miwu cloud login
miwu cloud login github --no-browser

# SSH / 远程终端设备码登录（在可信浏览器控制台生成一次性码，90 秒内隐藏输入）
miwu cloud login --device

# 管理员邮箱密码登录
miwu cloud login --admin admin@example.com

# 查看状态、已绑定设备并下线其他设备（自动撤销该设备关联的 Cloud 密钥）
miwu cloud status
miwu cloud devices
miwu cloud remove-device <device-id>
miwu cloud logout
```

> 非交互自动化环境可通过 `MIWU_CLOUD_ADMIN_PASSWORD`、`MIWU_CLOUD_LOGIN_CODE`、`MIWU_CLOUD_MFA_CODE`、`MIWU_CLOUD_VOUCHER` 与 `MIWU_CLOUD_SYNC_KEY` 传入凭据。

## 充值码与云端模型

1. **兑换充值码**：在桌面端点击 **兑换充值码** 或运行 `miwu cloud redeem` 输入 `rc-...` 充值码（充值到当前币种的个人钱包；兑换前请确认当前计费付款主体是个人还是组织共享额度）。
2. **接入云端模型**：
   - 桌面端：在 **云端模型** 勾选所需模型（1–256 个），点击 **接入 miwu**，miwu 会自动创建/更新 `miwu-cloud` 供应商并签发设备绑定密钥。
   - 命令行：
     ```sh
     miwu cloud models
     miwu cloud connect [model ...]
     miwu cloud test <model> --confirm
     miwu cloud revoke <key-id>
     ```
   - `miwu cloud test <model> --confirm` 会发送一条最多 8 个输出 Token 的付费测试请求，并打印请求编号、付款主体和目录价估算（实际结算以账单为准）。
   - 退出登录不会自动撤销已签发的网关模型密钥，请在 **账户 → 模型密钥** 或通过 `miwu cloud revoke <id>` 单独撤销。

## 端到端加密配置同步（E2EE Sync）

miwu Cloud 使用本机 **AES-256-GCM** 加密同步可移植配置，同步密钥（`miwue_...`）仅保存在你的密码管理器中，**永远不会上传或由 miwu 自动存储**，重置账户密码也无法找回。

- **同步范围**：供应商及凭据（自动剔除设备绑定的 `miwu-cloud` `rk_*` 密钥）、路由规则、首选供应商、请求超时与 Fusion 虚拟模型。
- **保留在本机的内容**：网关监听端口、插件与本地路径、请求日志、Agent 档案与会话、同步密钥及 Portal 登录态。

引用本地脚本文件的规则只保留在本机，内联脚本可以同步。下载配置后，如果某个档案的可选模型因供应商变化而减少，恢复备份时会还原该列表。之后手动修改过的列表会保留。下载或保存失败不会替换上一次成功同步前的备份。

### 桌面端操作

1. 首台设备点击 **设置同步**，生成同步密钥并确认已安全保存后上传。
2. 新设备登录后，在同步面板输入原同步密钥并点击 **下载**；下载前 miwu 会自动把本机原配置加密备份，可随时通过 **恢复本地备份** 回滚。
3. 后续点击 **立即同步**；双端均有修改时可选择 **保留云端版本** 或 **保留本地版本**。

### CLI 同步与重置命令

```sh
miwu cloud keygen
miwu cloud push [--replace]
miwu cloud pull [--replace]
miwu cloud sync
miwu cloud restore

# 丢失同步密钥时：确认本机配置完整可信、5 分钟内重新登录后重置云端快照
miwu cloud reset-sync --confirm
```

## 个人设备组网（Personal Device Network）

个人设备组网允许你通过出站加密隧道（`miwu-restai --cloud-edge`）将本机直连供应商的模型共享给自己的其他设备调用，供应商密钥始终留在本地设备上，且 Cloud 仅转发不扣减 Cloud 余额（上游供应商可能按正常用量计费）。

### 启用与调用

```sh
# 1. 创建或轮换个人组网密钥（请立即妥善保存）
miwu cloud network key --confirm

# 2. 启动本机模型共享（可一次指定 1..128 个 provider/model，按 Ctrl+C 停止）
miwu cloud network start my-provider/my-model

# 3. 在另一终端查看个人 Base URL 与含设备 ID 的完整模型名
miwu cloud network

# 4. 查看最近 50 条组网请求用量与估算费用，或撤销组网密钥
miwu cloud network usage
miwu cloud network revoke --confirm
```

在桌面端也可直接在 **miwu Cloud → 设备组网** 勾选本地模型并点击 **开始共享**（退出 miwu 时自动停止共享）。

### 当前限制

- 仅暴露 OpenAI 兼容的 **`/v1/chat/completions`** 接口（含流式响应）；设备离线时请求直接失败，不会回退到付费云模型。
- 仅支持可由 RestAI 直连的 HTTPS 或本机回环 HTTP 供应商，**暂不支持**：重新共享 `miwu-cloud` / 组网密钥、通配符模型 `*`、账号插件连接器、自定义请求头、自定义请求体或请求转换器。
