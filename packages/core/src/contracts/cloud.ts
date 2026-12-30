export type CloudOffer = {
  id: string;
  name: string;
  currency: string;
  inputPerMillion: string | null;
  outputPerMillion: string | null;
};
export type CloudDevice = { id: string; name: string; lastSeenAt: string; current: boolean; keyCount: number };
export type CloudAccount = { sharedQuota?: { name: string; availableForRequests: boolean } | null; currency: string; balance: string; held: string; available: string };
export type StripeTopup = { minimum: string; maximum: string; bonusBps: string };
const paymentMessages = {
  insufficient_funds: ["银行卡余额不足，请换一张卡或补足余额后重试。","Your card has insufficient funds. Use another card or add funds and try again."],
  expired_card: ["银行卡已过期，请换一张卡。","Your card has expired. Use another card."],
  incorrect_cvc: ["银行卡安全码有误，请检查后重试。","The card security code is incorrect. Check it and try again."],
  incorrect_number: ["银行卡号有误，请检查后重试。","The card number is incorrect. Check it and try again."],
  invalid_expiry_month: ["银行卡有效期月份有误，请检查后重试。","Check the expiry month on your card."],
  invalid_expiry_year: ["银行卡有效期年份有误，请检查后重试。","Check the expiry year on your card."],
  authentication_required: ["需要发卡行验证，请完成验证后再付款。","Your bank requires authentication. Complete verification to pay."],
  payment_intent_authentication_failure: ["付款验证失败，请重新验证或换一张卡。","Payment authentication failed. Try verifying again or use another card."],
  card_not_supported: ["此卡不支持该笔付款，请换一张卡。","This card does not support this payment. Use another card."],
  currency_not_supported: ["该支付方式不支持此币种，请更换支付方式。","This payment method does not support the currency. Use another method."],
  issuer_not_available: ["暂时无法联系发卡行，请稍后重试。","Your card issuer is unavailable. Try again later."],
  processing_error: ["支付处理出错，请先核对订单再重试。","Payment processing failed. Check your order before retrying."],
  transaction_not_allowed: ["发卡行不允许该笔交易，请联系发卡行或换卡。","Your issuer does not allow this transaction. Contact your issuer or use another card."],
  try_again_later: ["发卡行暂时未批准付款，请稍后重试。","Your issuer did not approve the payment. Try again later."],
  invalid_amount: ["该支付方式不接受此金额，请核对充值金额。","This payment method does not accept the amount. Check the top-up amount."],
  card_declined: ["银行卡付款被拒绝，请联系发卡行或换一张卡。","Your card was declined. Contact your issuer or use another card."],
} as const;

type PaymentReason = keyof typeof paymentMessages;
export function isPaymentReason(value: unknown): value is PaymentReason {
  return typeof value === "string" && Object.hasOwn(paymentMessages, value);
}

export function paymentFailureMessage(reason?: PaymentReason): readonly [string, string] {
  return isPaymentReason(reason) ? paymentMessages[reason] : [
    "有付款尝试未成功，请先核对订单，再尝试其他支付方式。",
    "A payment attempt failed. Check the order before trying another payment method."
  ];
}

export type StripeOrder = {
  id: string;
  paymentIssue?: "paymentDeclined";
  paymentReason?: PaymentReason;
  amount: string;
  currency: string;
  status: "OPEN" | "PAID" | "CLOSED" | "REFUND_PENDING" | "REFUNDED";
};

// Both supported wallet currencies use two minor-unit digits.
export function topupCents(value: string) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(value)) return 0;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
export function validTopup(amount: string, policy: StripeTopup) {
  const cents = topupCents(amount);
  return cents > 0 && cents >= topupCents(policy.minimum) && cents <= topupCents(policy.maximum);
}
export type CloudKey = { id: string; name: string; deviceId?: string };
export type CloudProvider = "github" | "google";
export type CloudUser = { uid: string; email: string; name?: string; avatar?: string };
export type NetworkLimits = {
  visibility: "private" | "invite" | "link" | "market";
  maxConcurrency?: number;
  maxRequests?: number;
  maxRequestsPerUser?: number;
  maxUsers?: number;
  maxOutputTokens?: number;
};
export type NetworkPolicy = NetworkLimits & { recipients?: string[] };
export type NetworkListing = NetworkLimits & { id: string; models: string[] };
export type NetworkMarketItem = NetworkListing & { added: boolean };
export type NetworkStats = NetworkLimits & { requests: number; active: number };
export type NetworkInvitation = { code: string; link: string };

export function validNetworkLimit(value?: number) {
  return value === undefined || (Number.isSafeInteger(value) && value > 0);
}

export function validNetworkPolicy(policy: NetworkPolicy) {
  if (!policy || !["private", "invite", "link", "market"].includes(policy.visibility) ||
    ![policy.maxConcurrency, policy.maxRequests, policy.maxRequestsPerUser, policy.maxOutputTokens].every(validNetworkLimit)) return false;
  if (policy.visibility === "link" ? !validNetworkLimit(policy.maxUsers) : policy.maxUsers !== undefined) return false;
  const emails = policy.recipients;
  return policy.visibility !== "invite" ? emails === undefined :
    Array.isArray(emails) && emails.length > 0 &&
    emails.every(email => typeof email === "string" && email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email));
}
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
  stripe?: StripeTopup;
  offers?: CloudOffer[];
  keys?: CloudKey[];
  devices?: CloudDevice[];
  sync?: CloudSyncStatus;
  network?: {
    baseUrl: string;
    hasKey: boolean;
    sharing: boolean;
    devices: Array<{ name: string; shareId?:string; models: string[]; limits?: NetworkStats }>;
    received?: NetworkListing[];
    localShareId?: string;
    publisherPin?: string;
    proxy?: {shareId:string;baseUrl:string};
    approved?: string[];
    publicKey?: string;
    canInvite?: boolean;
  };
};

export type CloudSyncMode = "push" | "pull" | "sync" | "restore" | "reset";
export type CloudConfigChange =
  | { action: "connect"; models: string[] }
  | { action: "sync"; mode: CloudSyncMode; key: string; replace?: boolean; expectedRevision?: number };
export type CloudRequest =
  | { action: "networkStart"; uid: string; models: string[]; configRevision: string; policy?: NetworkPolicy }
  | { action: "networkStop" | "networkPortal" | "networkInvite"; uid: string }
  | { action: "networkProxy"; uid:string; shareId:string; publisherPin?:string; rotate:true }
  | { action: "networkProxyStop"; uid:string }
  | { action: "networkMarket"; uid: string; cursor?: number }
  | { action: "networkTrust"; uid: string; shareId: string; publicKey: string; allow: boolean }
  | { action: "networkAccept"; uid: string; invitation: { code: string } | { shareId: string } }
  | { action: "status" }
  | { action: "identity" }
  | { action: "oauth"; provider: CloudProvider }
  | { action: "verifyMfa"; code: string }
  | { action: "cancelOAuth" }
  | { action: "logout" | "keygen"; uid: string }
  | { action: "stripeCheckout"; uid: string; amount: string; currency: string; idempotencyKey: string }
  | { action: "stripeStatus"; uid: string; orderId: string }
  | { action: "revoke" | "removeDevice"; uid: string; id: string }
  | (CloudConfigChange & { uid: string; configRevision: string });

export type CloudProblem =
  | "invalidShare" | "invalidInvitation"
  | "mfaRequired"
  | "unavailable" | "expired" | "closed" | "invalidLogin" | "registration" | "rateLimit"
  | "payment" | "paymentAmount" | "paymentRetry" | "paymentSupport"
  | "invalidKey" | "authentication" | "tooLarge" | "unknownSnapshot"
  | "conflict" | "rollback" | "missing" | "noBackup" | "newDevice" | "staleConfig"
  | "invalidModels" | "existingProvider" | "busy" | "runtime" | "failed"
  | "upgrade" | "reauth" | "oauthUnavailable" | "oauthFailed" | "oauthCancelled" | "oauthTimeout" | "oauthUnverified";
export type CloudResult =
  | { ok: false; error: CloudProblem }
  | { ok: true; dashboard?: CloudDashboard; order?: StripeOrder; generatedKey?: string; invitation?: NetworkInvitation;
      proxy?:{baseUrl:string;token:string}; market?: NetworkMarketItem[]; outcome?: "push" | "pull" | "same" | "restore" };
