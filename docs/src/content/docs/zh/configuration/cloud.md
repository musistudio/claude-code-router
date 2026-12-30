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

> 非交互自动化环境可通过 `MIWU_CLOUD_ADMIN_PASSWORD`、`MIWU_CLOUD_LOGIN_CODE`、`MIWU_CLOUD_MFA_CODE` 与 `MIWU_CLOUD_SYNC_KEY` 传入凭据。

## Stripe 充值

登录后，运行 `miwu cloud status` 查看个人钱包币种和充值限额。服务器启用 Stripe、允许充值且当前由个人付费时，桌面端的可用余额旁会显示 **Stripe 充值**。输入金额，在系统浏览器中核对币种与金额后付款。回到桌面端会自动查单，也可点击 **核对支付结果**。

命令行可用以下命令为美元钱包充值。人民币钱包使用 `CNY`，金额最多两位小数。通过 SSH 操作时，可在充值命令末尾添加 `--no-browser` 获取支付链接。请勿分享链接或将其写入日志。

```sh
miwu cloud topup 10 USD
miwu cloud order <订单号>
```

`OPEN` 表示还未确认到账，`PAID` 表示已入账。付款后如有延迟，请核对原订单，避免重复支付。也可在网页控制台的 **充值与订阅** 查看订单、购买套餐或手动续费。浏览器和桌面端独立登录，请确认使用同一账户。

## 接入云端模型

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

客户端与 Cloud 需要一起升级。升级会使旧版组网密钥失效。发布端在桌面端选择本机模型并开始共享，或执行第一条命令。记下本机生成的共享 ID（`share-…`）。调用方先登录，按下文接收邀请或添加市场条目，再签发设备密钥。自己的其他设备也需要批准。

```sh
miwu cloud network start my-provider/my-model
miwu cloud network key --confirm
miwu cloud network identity
miwu cloud network proxy <share-id> <publisher-pin>
```

发布设备每次开启共享都会生成新的 `mw2.…` 加密公钥串。请通过独立可信渠道把完整公钥串交给调用方，作为 `<publisher-pin>`。请勿使用 Cloud 网页或模型目录提供的值。同一台发布设备上可省略此参数。升级时请先停止旧共享，同时更新 Cloud 和两端客户端。新版本拒绝明文请求。

调用端与发布端对请求和响应进行端到端加密。Cloud 能看到模型名、输出上限、路由和身份信息、流量大小、时间及用量汇总，也能阻断连接。流式响应逐段验真，只有验证结束帧并正常读完后才会输出 `[DONE]`。连接中断时请将已收到的内容视为部分结果。普通托管云模型调用不在本保护范围内。

保持共享进程运行。调用端在「设备组网」启动本机加密代理，或运行 `miwu cloud network key --confirm` 后将密钥输入 `miwu cloud network proxy <share-id> <publisher-pin>`。在 OpenAI 兼容客户端填写代理显示的回环地址、临时令牌和完整模型名。仅将令牌交给可信的本机应用。

默认仅自己可用。邀请和市场添加只建立 Cloud 成员资格。除发布设备本身外，所有设备都需在本次共享中单独授权。调用方通过独立渠道提供 `miwu cloud network identity` 显示的完整公钥。发布者核对后在本机批准，或执行 `miwu cloud network allow <share-id> <public-key> --confirm`。单独撤销时将 `allow` 换成 `deny`。重新共享需要重新批准。共享设备和模型供应商可读取推理正文。

签名私钥按服务器与账号保存在本机配置目录，不参与同步。轮换组网密钥只替换本设备凭据。退出签发会话、撤销设备或账号安全变更会使相应密钥失效。`miwu cloud network revoke --confirm` 撤销全账号组网密钥。发布端用 `miwu cloud network trusted <share-id>` 查看已批准公钥。撤销某个成员后，旧码在本次共享内无法恢复其权限。已提交上游的请求仍可能计费。配置版本变化会停止本次共享，需确认后重新启动。

### 邀请用户和发布到模型市场

```sh
# 只允许已验证邮箱的指定账号接收。保持进程运行
miwu cloud network start local/chat --invite alex@example.com,sam@example.com --concurrency 2 --max-requests 100 --per-user 25 --max-output-tokens 2048

# 或将所选模型发布到市场
miwu cloud network start local/chat --market --concurrency 1 --max-requests 30

# 接收端在隐藏提示中粘贴分享码或完整链接
miwu cloud network accept

# 或从市场查找并添加一个共享
miwu cloud network market
miwu cloud network add <share-id>
miwu cloud network
```

- 模型和受邀账号白名单均不设数量上限。打开分享链接后，使用受邀账号在「设备组网」确认接收。也可在客户端粘贴链接或分享码。自动化可用环境变量 `MIWU_CLOUD_SHARE_CODE`。请勿分享组网密钥。
- 市场展示供应商名和模型名。接收方在「模型目录 → 共享模型市场」或桌面端「模型市场」中添加共享，获批后用加密代理的本机地址、临时令牌和完整的 `share-…/供应商/模型` 调用。共享设备和上游可读取消息，请勿发送敏感数据。
- 并发、总请求数、每人请求数、单次输出 Token 限制均可留空，默认不限。需要限制时填写正整数，共享策略不设固定上限。共享者和接收者的所有选中模型合计使用一次共享的总额度。已接收的请求即使转发失败也计次，流式请求结束才释放并发。超出并发或次数时返回 HTTP 429。
- 单次输出上限会作为请求参数发往上游。指定更高值会被拒绝，实际生成量取决于供应商。它不限制输入 Token 或供应商总费用。组网仅支持文本对话及函数工具，不接受远程媒体或供应商扩展。停止或重新开启共享、会话到期、Cloud 重启都会使旧授权和分享码失效。

### 当前限制

- 仅暴露 OpenAI 兼容的 **`/v1/chat/completions`** 接口（含流式响应）；设备离线时请求直接失败，不会回退到付费云模型。
- 仅支持可由 RestAI 直连的 HTTPS 或本机回环 HTTP 供应商，**暂不支持**：重新共享 `miwu-cloud` / 组网密钥、通配符模型 `*`、账号插件连接器、自定义请求头、自定义请求体或请求转换器。
