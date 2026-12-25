export type CloudOffer = {
  id: string;
  name: string;
  currency: string;
  inputPerMillion: string | null;
  outputPerMillion: string | null;
};
export type CloudDevice = { id: string; name: string; lastSeenAt: string; current: boolean; keyCount: number };
export type CloudAccount = { sharedQuota?: { name: string; availableForRequests: boolean } | null; currency: string; balance: string; held: string; available: string };
export type CloudKey = { id: string; name: string; deviceId?: string };
export type CloudProvider = "github" | "google";
export type CloudUser = { uid: string; email: string; name?: string; avatar?: string };
export type CloudSyncStatus = {
  revision: number;
  updatedAt: string | null;
  hasBackup: boolean;
  lastRevision?: number;
};
export type CloudDashboard = {
  origin: string;
  user?: CloudUser;
  account?: CloudAccount;
  offers?: CloudOffer[];
  keys?: CloudKey[];
  devices?: CloudDevice[];
  sync?: CloudSyncStatus;
  network?: {
    baseUrl: string;
    hasKey: boolean;
    sharing: boolean;
    devices: Array<{ name: string; models: string[] }>;
  };
};

export type CloudSyncMode = "push" | "pull" | "sync" | "restore" | "reset";
export type CloudConfigChange =
  | { action: "connect"; models: string[] }
  | { action: "sync"; mode: CloudSyncMode; key: string; replace?: boolean; expectedRevision?: number };
export type CloudRequest =
  | { action: "networkStart"; uid: string; models: string[]; configRevision: string }
  | { action: "networkStop" | "networkPortal"; uid: string }
  | { action: "status" }
  | { action: "identity" }
  | { action: "oauth"; provider: CloudProvider }
  | { action: "verifyMfa"; code: string }
  | { action: "cancelOAuth" }
  | { action: "logout" | "keygen"; uid: string }
  | { action: "redeem"; uid: string; code: string }
  | { action: "revoke" | "removeDevice"; uid: string; id: string }
  | (CloudConfigChange & { uid: string; configRevision: string });

export type CloudProblem =
  | "mfaRequired"
  | "unavailable" | "expired" | "closed" | "invalidLogin" | "registration" | "rateLimit"
  | "voucher" | "invalidKey" | "authentication" | "tooLarge" | "unknownSnapshot"
  | "conflict" | "rollback" | "missing" | "noBackup" | "newDevice" | "staleConfig"
  | "invalidModels" | "existingProvider" | "busy" | "runtime" | "failed"
  | "upgrade" | "reauth" | "oauthUnavailable" | "oauthFailed" | "oauthCancelled" | "oauthTimeout" | "oauthUnverified";
export type CloudResult =
  | { ok: false; error: CloudProblem }
  | { ok: true; dashboard?: CloudDashboard; generatedKey?: string; outcome?: "push" | "pull" | "same" | "restore" };
