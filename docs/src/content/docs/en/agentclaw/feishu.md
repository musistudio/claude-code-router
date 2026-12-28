---
title: AgentClaw Feishu setup
pageTitle: AgentClaw Feishu
eyebrow: AgentClaw
lead: "Connect agent messages to Feishu (Lark) groups or app chats, with optional handoff after your screen locks. Covers creating an enterprise self-built app, enabling the bot capability, and verifying the connection."
---

## Who this is for

Feishu is for teams that want agent messages in a Feishu group or app chat. miwu connects to Feishu apps using App Secret auth.

> New to AgentClaw? Read the AgentClaw overview and usage and configuration first, then come back here for a single platform.

## The fields you'll use

| Name in the Feishu dashboard | miwu field | Required | Notes |
| --- | --- | --- | --- |
| App ID | App ID | Required | App identifier, usually starts with `cli_` |
| App Secret | App Secret | Required | App secret |
| Feishu / Lark domain | Domain | Optional | Usually blank for mainland Feishu; fill for Lark or special domains |

## Step 1: Create an enterprise self-built app

1. Open the [Feishu Open Platform](https://open.feishu.cn/).
2. Go to the developer backend.
3. Click `创建应用` (Create App).
4. Choose `企业自建应用` (Enterprise Self-Built App).
5. Name it, e.g. `miwu`.
6. Fill in the description and upload an icon.
7. Create the app.

## Step 2: Copy the App ID and App Secret

1. Open the app you just created.
2. Open `基础信息` (Basic Info).
3. Go to `凭证与基础信息` (Credentials & Basic Info).
4. Copy `App ID`.
5. Copy `App Secret`.

These two are the required fields in miwu.

## Step 3: Enable the bot capability

1. In the app backend, open `应用能力` (App Capabilities).
2. Click `添加应用能力` (Add App Capability).
3. Find `机器人` (Bot) and add or enable it.
4. Set the bot name and avatar.

> Without the bot capability, the Feishu chat may show no input box and won't receive user messages.

## Step 4: Request message permissions

1. Open `开发配置` (Development Config).
2. Go to `权限管理` (Permission Management).
3. Add application identity permissions.
4. At minimum, enable "read single-chat messages sent to the bot".
5. To support @-mentions in groups, enable "read group messages that @-mention the bot".
6. To let the agent reply, enable "send messages as the app".
7. Save.

> Permission names vary slightly across tenants. When you see identifiers like `im:message.p2p_msg:readonly`, `im:message.group_at_msg:readonly`, `im:message:send_as_bot`, prefer those message-related ones.

## Step 5: Configure event subscriptions

1. Open `事件与回调` (Events & Callbacks).
2. Choose long-connection (or WebSocket) mode.
3. Add the event `im.message.receive_v1`.
4. Save.

## Step 6: Publish or install the app

1. Open `版本管理与发布` (Version Management & Release) and create a new version.
2. Confirm the visibility scope — for testing, choose just yourself or a small range.
3. Submit for release.
4. If the enterprise requires review, wait for approval.
5. Find the app in the Feishu client, or add the bot to the target group.

## Wire it up in miwu

1. Open **Settings → Bots** in miwu and click **Add Bot**.
2. Pick **Feishu** as the platform.
3. Auth is **App Secret**.
4. Fill in **App ID** and **App Secret**.
5. For Lark or a special domain, fill in **Domain**.
6. Save the bot.
7. Open **Workspace → Configuration → Agent Inspector** and edit the Agent Profiles you want to attach it to.
8. Turn on **Bot** and select the bot.
9. Optionally enable **Forward agent messages** or **Handoff** (next section).
10. Reopen the agent from miwu.

## Forward or handoff

- **Forward agent messages**: forwards regardless of lock state. Good when you want full output in Feishu.
- **Handoff**: only forwards after the screen locks. Pair with Idle seconds and a target device.

> For lock-screen-only alerts, use **Handoff** without **Forward agent messages**.

## Test it

1. Open the agent from miwu and trigger a message.
2. Check Feishu to confirm the app received it and replied.
3. For groups, add the app to the target group first and confirm members can see it.

> **How to tell it worked:** Feishu shows the agent's message, and replies keep the agent going.

## Common issues

- **Auth fails**: re-copy App ID and App Secret.
- **No input box in chat**: check the bot capability, event subscription, and that the app is published to the current member's visibility scope.
- **No response in a group**: @-mention the bot first, and confirm the event subscription includes `im.message.receive_v1`.
- **Lark / special domain**: confirm Domain is the value the platform requires.
