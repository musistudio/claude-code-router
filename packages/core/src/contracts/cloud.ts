export type CloudOffer = {
  id: string;
  name: string;
  currency: string;
  inputPerMillion: string | null;
  outputPerMillion: string | null;
};
export type CloudAccount = { currency: string; balance: string; held: string; available: string };
export type CloudKey = { id: string; name: string };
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
  sync?: CloudSyncStatus;
};

export type CloudSyncMode = "push" | "pull" | "sync" | "restore";
export type CloudConfigChange =
  | { action: "connect"; models: string[] }
  | { action: "sync"; mode: CloudSyncMode; key: string; replace?: boolean };
export type CloudRequest =
  | { action: "status" }
  | { action: "identity" }
  | { action: "oauth"; provider: CloudProvider }
  | { action: "cancelOAuth" }
  | { action: "logout" | "keygen"; uid: string }
  | { action: "redeem"; uid: string; code: string }
  | { action: "revoke"; uid: string; id: string }
  | (CloudConfigChange & { uid: string; configRevision: string });

export type CloudProblem =
  | "unavailable" | "expired" | "closed" | "invalidLogin" | "registration" | "rateLimit"
  | "voucher" | "invalidKey" | "authentication" | "tooLarge" | "unknownSnapshot"
  | "conflict" | "rollback" | "missing" | "noBackup" | "newDevice" | "staleConfig"
  | "invalidModels" | "existingProvider" | "busy" | "runtime" | "failed"
  | "oauthUnavailable" | "oauthFailed" | "oauthCancelled" | "oauthTimeout" | "oauthUnverified";
export type CloudResult =
  | { ok: false; error: CloudProblem }
  | { ok: true; dashboard?: CloudDashboard; generatedKey?: string; outcome?: "push" | "pull" | "same" | "restore" };
