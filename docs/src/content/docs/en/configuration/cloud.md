---
title: miwu Cloud
pageTitle: miwu Cloud
eyebrow: Detailed configuration
lead: Connect hosted Cloud models, sync portable settings across trusted devices with AES-256-GCM end-to-end encryption, and share direct local models over the Personal Device Network.
---

## Server origin and shared session

miwu Desktop and the `miwu cloud` CLI share the same Cloud server setting (`cloud/server.json`), login session, sync cursor, and encrypted backup format whenever they point to the same configuration directory.

- **Manage server origin**:
  - Check current origin: `miwu cloud server`
  - Point to a private deployment (bare HTTPS or loopback HTTP origin only): `miwu cloud server https://your-host.example`
  - Restore packaged default: `miwu cloud server --default`
  - Temporary override: set `MIWU_CLOUD_URL` before launching (takes precedence over `cloud/server.json`; Desktop, CLI and Docker default to `https://usemiwu.dev`, while release builds inject an HTTPS origin via `MIWU_CLOUD_RELEASE_URL`).

## Sign-in, 2FA, and device management

### Desktop sign-in

Click the avatar button in the sidebar footer (or top-right when collapsed) to open **miwu Cloud**:

- Desktop supports **GitHub** and **Google** OAuth sign-in through your system browser.
- If two-factor authentication (2FA) is enabled, enter a 6-digit TOTP code or one-time recovery code before miwu saves the session and links the device.
- Open **Account** at the top right to review your email, server origin, total/held balances, linked **Devices**, and active **Model keys**.

### CLI sign-in and remote device sign-out

```sh
# Browser OAuth (optionally pass github or google; add --no-browser to open manually)
miwu cloud login
miwu cloud login github --no-browser

# SSH / remote device-code login (generate a one-time code in web Console, paste within 90s)
miwu cloud login --device

# Administrator email/password login
miwu cloud login --admin admin@example.com

# Check status, inspect devices, and revoke another device + its linked Cloud keys
miwu cloud status
miwu cloud devices
miwu cloud remove-device <device-id>
miwu cloud logout
```

> For non-interactive environments, credentials can be provided via `MIWU_CLOUD_ADMIN_PASSWORD`, `MIWU_CLOUD_LOGIN_CODE`, `MIWU_CLOUD_MFA_CODE`, and `MIWU_CLOUD_SYNC_KEY`.

## Stripe top-ups

After signing in, run `miwu cloud status` to see your wallet currency and limits. **Top up with Stripe** appears beside the desktop balance when the server enables Stripe and personal top-ups, and your organization is not paying for inference. Enter an amount and review the currency and total in your browser. The app checks payment when you return. You can also click **Check payment**.

For a USD wallet, use the commands below. Use `CNY` for a CNY wallet. Enter at most two decimal places. Over SSH, append `--no-browser` to the first command to get a private checkout link. Keep it out of logs.

```sh
miwu cloud topup 10 USD
miwu cloud order <id>
```

`OPEN` means the payment is unconfirmed. `PAID` means the wallet was credited. If confirmation takes time, check the original order before making another payment. To review orders or buy and manually renew a plan, sign in to the web console with the same account and visit `/billing/commerce`.

## Connect Cloud models

- **Desktop**: Select 1–256 models under **Cloud models** and click **Add to miwu** to create or update the `miwu-cloud` provider with a device-bound key.
- **CLI**:
  ```sh
  miwu cloud models
  miwu cloud connect [model ...]
  miwu cloud test <model> --confirm
  miwu cloud revoke <key-id>
  ```
- `miwu cloud test <model> --confirm` sends one paid request (`max_tokens: 8`) and prints the request ID, billing payer, and list-price estimate (settled amount appears in Billing).
- Signing out does not automatically revoke issued gateway model keys. Revoke unused keys under **Account → Model keys** or via `miwu cloud revoke <id>`.

## End-to-end encrypted sync (E2EE)

miwu Cloud encrypts portable settings on-device with **AES-256-GCM**. Your private sync key (`miwue_...`) is never uploaded or stored automatically, and resetting your account password cannot recover it.

- **Synced scope**: Providers and credentials (excluding device-bound `miwu-cloud` `rk_*` keys), Router rules, preferred provider, request timeout, and Fusion virtual models.
- **Kept local**: Listener ports, plugins and local paths, request logs, Agent profiles and sessions, sync keys, and Portal cookies.

File-backed rules stay on the device. Inline scripts can sync. If a download removes models from a profile’s allowed list, restoring the backup also restores that list unless you have since edited it. Failed downloads or saves leave the previous backup intact.

### Desktop workflow

1. On your first device, open **Sync**, generate a sync key, save it in a password manager, and upload.
2. On another device, enter the original sync key and click **Download**. miwu saves an encrypted local backup before applying changes so you can restore anytime via **Restore local backup**.
3. Click **Sync now** for manual updates; if both sides changed, choose **Keep cloud version** or **Keep local version**.

### CLI sync and reset commands

```sh
miwu cloud keygen
miwu cloud push [--replace]
miwu cloud pull [--replace]
miwu cloud sync
miwu cloud restore

# If you lost your sync key: verify a trusted local copy, re-authenticate within 5 minutes, and reset
miwu cloud reset-sync --confirm
```

## Personal Device Network

Personal Device Network opens an outbound-only encrypted tunnel (`miwu-restai --cloud-edge`) so your other devices can call local models without exposing your machine or uploading provider keys. Cloud relays requests without debiting your Cloud balance (your upstream provider may still bill you).

### Starting and calling shared models

Upgrade the client and Cloud together. Legacy bearer keys expire on migration. Start sharing selected local models on Desktop or use the first command below. Note the local lease ID (`share-…`). On the calling device sign in and accept the invitation or market entry before issuing a device key. Your other devices also need approval.

```sh
miwu cloud network start my-provider/my-model
miwu cloud network key --confirm
miwu cloud network identity
miwu cloud network proxy <share-id> <publisher-pin>
```

Each new lease generates a fresh publisher pin starting with `mw2.`. Give the caller the entire pin over a trusted channel outside Cloud. Never accept a pin from a Cloud page or catalog. Only the publishing device can omit `<publisher-pin>`. Stop old shares and upgrade both clients and Cloud together. Plaintext requests are rejected.

Requests and responses are end-to-end encrypted between the calling and publishing devices. Cloud sees routing and identity metadata, model names, output limits, timing, traffic sizes and aggregate usage. It can interrupt delivery. The proxy authenticates each streaming record and releases `[DONE]` only after verifying the final record and reaching a clean end of stream. Treat interrupted streams as partial results. This protection does not cover ordinary hosted Cloud calls.

Keep the publisher running. On the calling device, start the encrypted proxy in Device Network, or run `miwu cloud network key --confirm` and enter that key at the prompt for `miwu cloud network proxy <share-id> <publisher-pin>`. Configure your trusted OpenAI client with the proxy’s loopback URL, temporary token and full model ID.

Sharing is private by default. Invitations and market listings establish Cloud membership. Each device except the publisher also needs explicit approval for this lease. Exchange the full public key from `miwu cloud network identity` outside Cloud. Verify it on the publishing device and approve it locally or run `miwu cloud network allow <share-id> <public-key> --confirm`. Use `deny` in place of `allow` to revoke access. Starting a new lease requires fresh approval. The publishing device and the model provider can read the content.

The signing key stays in the local profile for this server and account, outside sync. Rotation replaces this device’s network credential. Ending the issuing session, revoking the device or a security change invalidates the affected credentials. Use `miwu cloud network revoke --confirm` to revoke all network keys. The publisher can list approvals with `miwu cloud network trusted <share-id>`. A removed member cannot rejoin this lease using the old code. Already forwarded work may still be billed. Configuration revision changes stop sharing until the publisher starts again.

### Invitations and the shared model market

```sh
# Keep the publisher running. Invite existing Cloud accounts
miwu cloud network start local/chat --invite alex@example.com,sam@example.com --concurrency 2 --max-requests 100 --per-user 25 --max-output-tokens 2048

# Or list the selected model in the market
miwu cloud network start local/chat --market --concurrency 1 --max-requests 30

# Recipient pastes the code or full link at the hidden prompt
miwu cloud network accept

# Or find a market listing and add it by ID
miwu cloud network market
miwu cloud network add <share-id>
miwu cloud network
```

- Model and recipient lists have no fixed count limit. Sign in to the invited account and confirm the link under Device network or paste it into the desktop app. Automation can set `MIWU_CLOUD_SHARE_CODE`. Keep network keys private.
- Publishing displays the provider and model names. Add a listing from the Cloud model catalog or desktop model market. Once approved, use the encrypted proxy URL and temporary token with the full `share-…/provider/model` ID. The publisher and upstream can read your requests. Avoid sensitive data.
- Concurrency, total requests, requests per user and output tokens per call are unlimited by default. Set any of them to a positive integer to apply a limit. All users and selected models share the session limits. Failed attempts count, and streams occupy slots until completion. Excess concurrency or requests return HTTP 429.
- The publisher enforces the output cap before sending requests to the provider. Actual generation depends on the provider. Input tokens and total provider spend are separate. Network calls support text chat and function tools without remote media or provider extensions. Stopping, restarting, lease expiry and Cloud restarts invalidate the code and access grants.

### Current limitations

- Exposes OpenAI-compatible **`/v1/chat/completions`** only (streaming supported). Offline devices fail cleanly and never fall back to paid Cloud models.
- Requires a direct RestAI HTTPS or loopback HTTP provider: re-sharing `miwu-cloud` / network keys, wildcard `*` models, account plugin connectors, custom headers, custom bodies, and request transformers are not supported.
