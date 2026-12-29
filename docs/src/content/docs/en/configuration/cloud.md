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

> For non-interactive environments, credentials can be provided via `MIWU_CLOUD_ADMIN_PASSWORD`, `MIWU_CLOUD_LOGIN_CODE`, `MIWU_CLOUD_MFA_CODE`, `MIWU_CLOUD_VOUCHER`, and `MIWU_CLOUD_SYNC_KEY`.

## Vouchers and Cloud models

1. **Redeem a voucher**: Click **Redeem code** on Desktop or run `miwu cloud redeem` with an `rc-...` code. Vouchers credit the personal wallet in its configured currency; verify whether inference is billed to your personal wallet or an organization shared quota before redeeming.
2. **Connect Cloud models**:
   - **Desktop**: Select 1–256 models under **Cloud models** and click **Add to miwu** to create or update the `miwu-cloud` provider with a device-bound key.
   - **CLI**:
     ```sh
     miwu cloud models
     miwu cloud connect [model ...]
     miwu cloud test <model> --confirm
     miwu cloud revoke <key-id>
     ```
   - `miwu cloud test <model> --confirm` sends one paid request (`max_tokens: 8`) and prints the request ID, billing payer, and list-price estimate (settled amount appears in Billing).
   - Signing out does not automatically revoke issued gateway model keys; revoke unused keys under **Account → Model keys** or via `miwu cloud revoke <id>`.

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

```sh
# 1. Create or rotate your personal network bearer key (store securely)
miwu cloud network key --confirm

# 2. Share 1..128 local provider/model entries until Ctrl+C
miwu cloud network start my-provider/my-model

# 3. In another terminal, inspect your personal Base URL and device-qualified model IDs
miwu cloud network

# 4. Inspect the last 50 requests and estimated cost, or revoke the network key
miwu cloud network usage
miwu cloud network revoke --confirm
```

On Desktop, select local models under **miwu Cloud → Device Network** and click **Start sharing** (sharing stops automatically when miwu quits).

### Current limitations

- Exposes OpenAI-compatible **`/v1/chat/completions`** only (streaming supported). Offline devices fail cleanly and never fall back to paid Cloud models.
- Requires a direct RestAI HTTPS or loopback HTTP provider: re-sharing `miwu-cloud` / network keys, wildcard `*` models, account plugin connectors, custom headers, custom bodies, and request transformers are not supported.
