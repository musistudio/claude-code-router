export type BotGatewayAuthInputType = "text" | "password";

export type BotGatewayAuthFieldSpec = {
  key: string;
  label: string;
  placeholder?: string;
  required?: boolean;
  type?: BotGatewayAuthInputType;
};

export type BotGatewayAuthSpec = {
  fields: readonly BotGatewayAuthFieldSpec[];
  label: string;
  value: string;
};

export type BotGatewayPlatformSpec = {
  auth: readonly BotGatewayAuthSpec[];
  label: string;
  value: string;
};

export const botGatewayPlatformSpecs: readonly BotGatewayPlatformSpec[] = [
  {
    value: "weixin-ilink",
    label: "Weixin iLink",
    auth: [
      { value: "qr_login", label: "QR Login", fields: [] },
      {
        value: "bot_token",
        label: "Bot Token",
        fields: [
          { key: "botToken", label: "Bot Token", required: true, type: "password" },
          { key: "accountId", label: "Account ID" },
          { key: "userId", label: "User ID" }
        ]
      }
    ]
  },
  {
    value: "wecom",
    label: "WeCom",
    auth: [
      {
        value: "app_secret",
        label: "App Secret",
        fields: [
          { key: "corpId", label: "Corp ID", required: true },
          { key: "agentId", label: "Agent ID", required: true },
          { key: "secret", label: "Secret", required: true, type: "password" }
        ]
      }
    ]
  },
  {
    value: "slack",
    label: "Slack",
    auth: [
      {
        value: "bot_token",
        label: "Bot Token",
        fields: [
          { key: "botToken", label: "Bot Token", placeholder: "xoxb-...", required: true, type: "password" },
          { key: "signingSecret", label: "Signing Secret", type: "password" },
          { key: "appToken", label: "App Token", placeholder: "xapp-...", type: "password" }
        ]
      },
      {
        value: "oauth2",
        label: "OAuth 2.0",
        fields: [
          { key: "botToken", label: "OAuth Bot Token", placeholder: "xoxb-...", required: true, type: "password" },
          { key: "signingSecret", label: "Signing Secret", type: "password" }
        ]
      }
    ]
  },
  {
    value: "discord",
    label: "Discord",
    auth: [
      {
        value: "bot_token",
        label: "Bot Token",
        fields: [
          { key: "botToken", label: "Bot Token", required: true, type: "password" },
          { key: "applicationId", label: "Application ID" },
          { key: "publicKey", label: "Public Key" }
        ]
      },
      {
        value: "oauth2",
        label: "OAuth 2.0",
        fields: [
          { key: "botToken", label: "OAuth Access Token", required: true, type: "password" },
          { key: "applicationId", label: "Application ID" },
          { key: "publicKey", label: "Public Key" }
        ]
      }
    ]
  },
  {
    value: "telegram",
    label: "Telegram",
    auth: [
      {
        value: "bot_token",
        label: "Bot Token",
        fields: [{ key: "botToken", label: "Bot Token", required: true, type: "password" }]
      }
    ]
  },
  {
    value: "line",
    label: "LINE",
    auth: [
      {
        value: "bot_token",
        label: "Bot Token",
        fields: [
          { key: "channelAccessToken", label: "Channel Access Token", required: true, type: "password" },
          { key: "channelSecret", label: "Channel Secret", type: "password" }
        ]
      }
    ]
  },
  {
    value: "feishu",
    label: "Feishu",
    auth: [
      {
        value: "app_secret",
        label: "App Secret",
        fields: [
          { key: "appId", label: "App ID", required: true },
          { key: "appSecret", label: "App Secret", required: true, type: "password" },
          { key: "verificationToken", label: "Verification Token", type: "password" },
          { key: "domain", label: "Domain" }
        ]
      }
    ]
  },
  {
    value: "dingtalk",
    label: "DingTalk",
    auth: [
      {
        value: "app_secret",
        label: "App Secret",
        fields: [
          { key: "appKey", label: "App Key", required: true },
          { key: "appSecret", label: "App Secret", required: true, type: "password" },
          { key: "robotCode", label: "Robot Code" }
        ]
      }
    ]
  },
  {
    value: "imessage",
    label: "iMessage",
    auth: [{ value: "local", label: "Local App", fields: [] }]
  }
];

export function isBotGatewayIntegrationConfigField(platform: string, key: string): boolean {
  return (
    [
      "transport",
      "dryRun",
      "applicationId",
      "publicKey",
      "appId",
      "appKey",
      "corpId",
      "agentId",
      "robotCode"
    ].includes(key) ||
    (platform === "weixin-ilink" && ["accountId", "userId", "botAgent", "routeTag"].includes(key)) ||
    (platform === "feishu" && ["domain", "appType", "receiveIdType", "tenantKey", "tenantAccessToken"].includes(key))
  );
}

export function createBotGatewayTenantId(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "ccr";
}

export function createBotGatewayStateDir(configId: string): string {
  const safe = configId.replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "default";
  return `~/.claude-code-router/bot-gateway/${safe}`;
}
