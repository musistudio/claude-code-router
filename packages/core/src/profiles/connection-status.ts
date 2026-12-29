import { isManagedAgent } from "../contracts/agent-catalog";
import type { AppConfig, ProfileClientApplyStatus, ProfileConfig, ProfileConnectionStatus, ProfileGatewayRequest } from "../contracts/app";
import { profileApiKeyId } from "./api-key";

// The gateway and the profile writers run in the same host process. Keep only
// the last authenticated inference per profile, independent of log capture.
export class ProfileConnectionSession {
  private readonly globalIds = new Set<string>();
  private readonly rows = new Map<string, ProfileConnectionStatus>();

  constructor(config: AppConfig, external = false) {
    const ids = new Set<string>();
    const ambiguous = new Set<string>();
    for (const profile of config.profile.profiles) {
      if (!profile.enabled) continue;
      const keyId = profileApiKeyId(profile);
      if (ids.has(keyId)) ambiguous.add(keyId);
      ids.add(keyId);
    }
    for (const profile of config.profile.profiles) {
      const enabled = config.profile.enabled !== false && profile.enabled;
      if (profile.scope === "global") this.globalIds.add(profile.id);
      this.rows.set(profile.id, {
        agent: profile.agent, profileId: profile.id, profileName: profile.name,
        writeState: enabled ? "pending" : "disabled",
        requestState: !enabled ? "disabled" : external || ambiguous.has(profileApiKeyId(profile)) ? "unavailable" : "waiting"
      });
    }
  }

  skipped(profile: ProfileConfig) {
    const row = this.rows.get(profile.id);
    if (row?.agent === profile.agent && row.writeState === "pending") row.writeState = "skipped";
  }

  applied(status: ProfileClientApplyStatus) {
    const row = status.profileId && this.rows.get(status.profileId);
    if (!row || row.agent !== status.client) return;
    // A client can send its first inference before its provider API
    // acknowledges the settings. Only clear traffic from the old settings.
    const receivedDuringApply = status.appliedAt && row.lastRequest && row.lastRequest.receivedAt >= status.appliedAt;
    if (isManagedAgent(row.agent) && status.changed && row.requestState === "received" && !receivedDuringApply) {
      row.requestState = "waiting";
      delete row.lastRequest;
    }
    row.appliedAt = status.appliedAt;
    row.writeState = !status.ok ? "failed" : !status.enabled ? "disabled"
      : status.skipped ? "skipped"
      : status.awaitingApproval && row.requestState !== "received" ? "approval"
      : !this.globalIds.has(row.profileId) && ["antigravity", "claude-desktop", "claude-science", "goose", "fx", "muse", "dim"].includes(row.agent) ? "on-launch" : row.agent === "claude-design" ? "managed"
      : status.changed === false ? "unchanged" : "written";
    row.path = row.writeState === "on-launch" || row.writeState === "managed" ? undefined : status.path;
    row.error = status.ok ? undefined : status.message;
    if (!status.enabled) {
      row.requestState = "disabled";
      delete row.lastRequest;
    }
  }

  receive(profile: ProfileConfig, transport: ProfileGatewayRequest["transport"]): ProfileGatewayRequest | undefined {
    const row = this.rows.get(profile.id);
    if (!row || row.agent !== profile.agent || row.requestState === "disabled" || row.requestState === "unavailable") return;
    row.requestState = "received";
    if (row.writeState === "approval") row.writeState = "written";
    // Completions update only their own request, even if turns finish out of order.
    row.lastRequest = { receivedAt: new Date().toISOString(), transport };
    return row.lastRequest;
  }

  snapshot(): ProfileConnectionStatus[] {
    return Array.from(this.rows.values(), row => ({
      ...row, ...(row.lastRequest && { lastRequest: { ...row.lastRequest } })
    }));
  }
}

export let profileConnections: ProfileConnectionSession | undefined;

export function startProfileConnections(config: AppConfig, external = false) {
  profileConnections = new ProfileConnectionSession(config, external);
}

export function stopProfileConnections() {
  profileConnections = undefined;
}
