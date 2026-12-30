import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OverviewStatisticsResetDialog, OverviewView } from "@miwu/ui/pages/home/components/dashboard.tsx";
import { AppI18nContext, appCopy } from "@miwu/ui/pages/home/shared/i18n.tsx";
import { formatProviderAccountMeterValue, providerAccountMeterDetailValidityProgress } from "@miwu/ui/pages/home/shared/provider-accounts.ts";
import type { GatewayProviderConfig, OverviewWidgetConfig, ProviderAccountSnapshot } from "@miwu/core/contracts/app.ts";
import { accountSnapshots, installBrowserGlobals, usageStats } from "../fixtures/index.ts";

installBrowserGlobals();

test("OverviewView waits for the startup snapshot before showing statistics", () => {
  const html = renderToStaticMarkup(
    <OverviewView overviewWidgets={[]} providerAccounts={[]} setUsageRange={() => undefined}
      usageLoading usageRange="24h" usageStats={usageStats("24h")} />
  );
  assert.match(html, /role="status"/);
  assert.doesNotMatch(html, /Reset statistics|Request heatmap/);
});

test("OverviewView shows the new charts and account cards with saved widget settings", () => {
  const widgets: OverviewWidgetConfig[] = [
    { enabled: true, id: "status", size: "4:1", type: "system-status", variant: "timeline" },
    { enabled: true, id: "account", size: "4:2", type: "account-balance", variant: "nested-rings" },
    { enabled: true, id: "metric-requests", metric: "requests", size: "1:1", type: "metric", variant: "card" },
    { enabled: true, id: "metric-cache", metric: "cache-ratio", size: "1:1", type: "metric", variant: "ring" },
    { enabled: true, id: "metric-errors", metric: "errors", size: "1:1", type: "metric", variant: "bar" },
    { enabled: true, id: "trend", size: "3:2", type: "usage-trend", variant: "composed" },
    { enabled: true, id: "activity", size: "4:2", type: "token-activity", variant: "heatmap" },
    { enabled: true, id: "token-mix", size: "2:2", type: "token-mix", variant: "stacked" },
    { enabled: true, id: "models", size: "2:2", type: "model-distribution", variant: "donut" },
    { enabled: true, id: "clients", size: "4:2", type: "client-analysis", variant: "table" },
    { enabled: true, id: "providers", size: "4:2", type: "provider-analysis", variant: "table" }
  ];

  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={widgets}
      providerAccounts={accountSnapshots()}
      refreshProviderAccounts={() => undefined}
      setUsageRange={() => undefined}
      usageRange="30d"
      usageStats={usageStats("30d")}
    />
  );

  assert.doesNotMatch(html, /<h2 class="[^"]*">Overview<\/h2>/);
  assert.match(html, /All providers/);
  assert.match(html, /All models/);
  assert.match(html, /Reset statistics/);
  assert.doesNotMatch(html, /aria-label="Overview layout"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /overview-heading-icon/);
  assert.match(html, /openai \/ Primary Key/);
  assert.match(html, /Request heatmap/);
  assert.match(html, /Requests and failures/);
  assert.match(html, /Route flow/);
  assert.doesNotMatch(html, /Usage Trend|Token Mix|System status|overview-metric-card/);
});

test("OverviewStatisticsResetDialog warns before deleting statistics", () => {
  const html = renderToStaticMarkup(
    <OverviewStatisticsResetDialog
      error=""
      open
      onClose={() => undefined}
      onConfirm={() => undefined}
    />
  );

  assert.match(html, /Reset overview statistics/);
  assert.match(html, /Reset Overview statistics\?/);
  assert.match(html, /Overview statistics data will be deleted and cannot be recovered\./);
  assert.match(html, /Request logs and configuration are not deleted\./);
  assert.match(html, />Cancel<\/button>/);
  assert.match(html, />Reset<\/button>/);
});

test("OverviewStatisticsResetDialog renders Chinese warning copy", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <OverviewStatisticsResetDialog
        error=""
        open
        onClose={() => undefined}
        onConfirm={() => undefined}
      />
    </AppI18nContext.Provider>
  );

  assert.match(html, /重置概览统计/);
  assert.match(html, /要重置概览统计数据吗？/);
  assert.match(html, /概览统计数据将被删除且无法恢复。/);
  assert.match(html, /请求日志和配置不会被删除。/);
  assert.match(html, />取消<\/button>/);
  assert.match(html, />重置<\/button>/);
});

test("OverviewView keeps Chinese token copy as Token", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <OverviewView
        overviewWidgets={[]}
        providerAccounts={accountSnapshots()}
        refreshProviderAccounts={() => undefined}
        setUsageRange={() => undefined}
        usageRange="30d"
        usageStats={usageStats("30d", { routeSeries: [{
          bucket: "2026-06-20T00:00:00.000Z", client: "agent", model: "model", provider: "provider",
          requestCount: 1, successCount: 1, errorCount: 0, costUsd: 0, totalTokens: 120, durationMs: 32
        }] })}
      />
    </AppI18nContext.Provider>
  );

  assert.match(html, /Token/);
  assert.doesNotMatch(html, /令牌/);
});

test("OverviewView keeps the analysis board with no saved widgets", () => {
  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={[]}
      providerAccounts={[]}
      setUsageRange={() => undefined}
      usageRange="7d"
      usageStats={usageStats("7d")}
    />
  );

  assert.doesNotMatch(html, /<h2 class="[^"]*">Overview<\/h2>/);
  assert.match(html, /All providers/);
  assert.match(html, /All models/);
  assert.match(html, /oa-board/);
  assert.doesNotMatch(html, /aria-label="Overview layout"/);
});

test("OverviewView renders all multi-provider account cards in a responsive grid without nested drag/resize handles or overflow truncation", () => {
  const accounts = Array.from({ length: 10 }, (_, index): ProviderAccountSnapshot => ({
    credentialId: `key-${index}`,
    meters: [
      {
        id: "balance",
        kind: "balance",
        label: "Balance",
        remaining: index + 1,
        unit: "USD"
      }
    ],
    provider: `provider-${index}`,
    source: "standard",
    status: "ok",
    updatedAt: "2026-06-30T00:00:00.000Z"
  }));

  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={[{ enabled: true, id: "account", size: "4:2", type: "account-balance", variant: "cards" }]}
      providerAccounts={accounts}
      refreshProviderAccounts={() => undefined}
      setUsageRange={() => undefined}
      usageRange="30d"
      usageStats={usageStats("30d")}
    />
  );

  assert.match(html, /data-provider-account-grid="true"/);
  assert.match(html, /provider-0/);
  assert.match(html, /provider-9/);
  assert.doesNotMatch(html, /overview-account-bento-more/);
  assert.doesNotMatch(html, /data-account-card-resize-handle/);
  assert.doesNotMatch(html, /data-account-card-drag-handle/);
});

test("OverviewView shows primary balance without noisy breakdown sub-meters", () => {
  const deepSeekAccount: ProviderAccountSnapshot = {
    credentialId: "deepseek",
    meters: [
      {
        id: "balance",
        kind: "balance",
        label: "Balance",
        remaining: 21.59,
        unit: "CNY"
      },
      {
        id: "granted_balance",
        kind: "balance",
        label: "Granted balance",
        remaining: 20,
        unit: "CNY"
      },
      {
        id: "topped_up_balance",
        kind: "balance",
        label: "Topped-up balance",
        remaining: 1.59,
        unit: "CNY"
      }
    ],
    provider: "DeepSeek",
    source: "standard",
    status: "ok",
    updatedAt: "2026-06-30T00:00:00.000Z"
  };

  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={[{ enabled: true, id: "account", size: "4:3", type: "account-balance", variant: "cards" }]}
      providerAccounts={[deepSeekAccount, accountSnapshots()[1]]}
      refreshProviderAccounts={() => undefined}
      setUsageRange={() => undefined}
      usageRange="30d"
      usageStats={usageStats("30d")}
    />
  );

  assert.match(html, /DeepSeek/);
  assert.match(html, /Balance/);
  assert.match(html, /¥21\.59/);
  assert.doesNotMatch(html, /Granted balance|Topped-up balance/);
});

test("OverviewView shows secondary meters on multi-quota account cards", () => {
  const account: ProviderAccountSnapshot = {
    credentialId: "test",
    meters: [
      {
        id: "5h",
        kind: "quota",
        label: "5 hour quota",
        limit: 100,
        remaining: 96,
        unit: "%",
        window: "5h"
      },
      {
        id: "weekly",
        kind: "quota",
        label: "Weekly quota",
        limit: 100,
        remaining: 91,
        unit: "%",
        window: "weekly"
      }
    ],
    provider: "Zhipu AI (China) - Coding Plan",
    source: "standard",
    status: "ok",
    updatedAt: "2026-08-14T14:04:44.000Z"
  };
  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={[{
        enabled: true,
        id: "account",
        size: "4:2",
        type: "account-balance",
        variant: "cards"
      }]}
      providerAccounts={[account, accountSnapshots()[1]]}
      refreshProviderAccounts={() => undefined}
      setUsageRange={() => undefined}
      usageRange="30d"
      usageStats={usageStats("30d")}
    />
  );

  assert.match(html, /5 hour quota/);
  assert.match(html, /Weekly quota/);
  assert.doesNotMatch(html, />\+1</);
});

test("OverviewView expands a single leftover account meter instead of showing plus one", () => {
  const account: ProviderAccountSnapshot = {
    credentialId: "test",
    meters: [
      {
        id: "5h",
        kind: "quota",
        label: "5 hour quota",
        limit: 100,
        remaining: 95,
        unit: "%",
        window: "5h"
      },
      {
        id: "weekly",
        kind: "quota",
        label: "Weekly quota",
        limit: 100,
        remaining: 91,
        unit: "%",
        window: "weekly"
      },
      {
        id: "daily",
        kind: "quota",
        label: "Daily quota",
        limit: 100,
        remaining: 88,
        unit: "%",
        window: "daily"
      },
      {
        id: "monthly",
        kind: "quota",
        label: "Monthly quota",
        limit: 100,
        remaining: 82,
        unit: "%",
        window: "monthly"
      }
    ],
    provider: "Zhipu AI (China) - Coding Plan",
    source: "standard",
    status: "ok",
    updatedAt: "2026-08-14T14:07:49.000Z"
  };
  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={[{
        enabled: true,
        id: "account",
        size: "1:3",
        type: "account-balance",
        variant: "cards"
      }]}
      providerAccounts={[account]}
      refreshProviderAccounts={() => undefined}
      setUsageRange={() => undefined}
      usageRange="30d"
      usageStats={usageStats("30d")}
    />
  );

  assert.match(html, /5 hour quota/);
  assert.match(html, /Monthly quota/);
  assert.doesNotMatch(html, />\+1</);
});

test("OverviewView does not render folded account meter counts", () => {
  const account: ProviderAccountSnapshot = {
    credentialId: "test",
    meters: [
      { id: "5h", kind: "quota", label: "5 hour quota", limit: 100, remaining: 95, unit: "%", window: "5h" },
      { id: "weekly", kind: "quota", label: "Weekly quota", limit: 100, remaining: 91, unit: "%", window: "weekly" },
      { id: "daily", kind: "quota", label: "Daily quota", limit: 100, remaining: 88, unit: "%", window: "daily" },
      { id: "monthly", kind: "quota", label: "Monthly quota", limit: 100, remaining: 82, unit: "%", window: "monthly" },
      { id: "yearly", kind: "quota", label: "Yearly quota", limit: 100, remaining: 80, unit: "%", window: "yearly" },
      { id: "credits", kind: "requests", label: "Request credits", remaining: 12, unit: "credits" }
    ],
    provider: "Zhipu AI (China) - Coding Plan",
    source: "standard",
    status: "ok",
    updatedAt: "2026-08-14T14:07:49.000Z"
  };
  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={[{
        enabled: true,
        id: "account",
        size: "1:3",
        type: "account-balance",
        variant: "cards"
      }]}
      providerAccounts={[account]}
      refreshProviderAccounts={() => undefined}
      setUsageRange={() => undefined}
      usageRange="30d"
      usageStats={usageStats("30d")}
    />
  );

  assert.match(html, /5 hour quota/);
  assert.doesNotMatch(html, />\+\d+</);
});

test("OverviewView preserves legacy account card order when configured", () => {
  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={[{
        accountCardOrder: ["anthropic::secondary", "openai::primary"],
        enabled: true,
        id: "account",
        size: "4:2",
        type: "account-balance",
        variant: "cards"
      }]}
      providerAccounts={accountSnapshots()}
      refreshProviderAccounts={() => undefined}
      setUsageRange={() => undefined}
      usageRange="30d"
      usageStats={usageStats("30d")}
    />
  );
  const anthropicIndex = html.indexOf("anthropic / Secondary Key");
  const openaiIndex = html.indexOf("openai / Primary Key");

  assert.ok(anthropicIndex >= 0);
  assert.ok(openaiIndex >= 0);
  assert.ok(anthropicIndex < openaiIndex);
});

test("OverviewView filters account balance widgets by multiple selected accounts", () => {
  const accounts = [
    ...accountSnapshots(),
    {
      credentialId: "third",
      credentialLabel: "Third Key",
      meters: [
        {
          id: "balance",
          kind: "balance",
          label: "Balance",
          remaining: 9,
          unit: "USD"
        }
      ],
      provider: "third-provider",
      source: "standard",
      status: "ok",
      updatedAt: "2026-06-30T00:00:00.000Z"
    } satisfies ProviderAccountSnapshot
  ];

  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={[{
        accountProviders: ["openai::primary", "third-provider::third"],
        enabled: true,
        id: "account",
        size: "4:2",
        type: "account-balance",
        variant: "cards"
      }]}
      providerAccounts={accounts}
      refreshProviderAccounts={() => undefined}
      setUsageRange={() => undefined}
      usageRange="30d"
      usageStats={usageStats("30d")}
    />
  );

  assert.match(html, /openai \/ Primary Key/);
  assert.match(html, /third-provider \/ Third Key/);
  assert.doesNotMatch(html, /anthropic \/ Secondary Key/);
});

test("OverviewView keeps legacy single accountProvider filters working", () => {
  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={[{
        accountProvider: "anthropic::secondary",
        enabled: true,
        id: "account",
        size: "4:2",
        type: "account-balance",
        variant: "cards"
      }]}
      providerAccounts={accountSnapshots()}
      refreshProviderAccounts={() => undefined}
      setUsageRange={() => undefined}
      usageRange="30d"
      usageStats={usageStats("30d")}
    />
  );

  assert.match(html, /anthropic \/ Secondary Key/);
  assert.doesNotMatch(html, /openai \/ Primary Key/);
});

test("OverviewView renders provider logos in account balance widgets", () => {
  const providers: GatewayProviderConfig[] = [
    { icon: "https://cdn.example.test/openai.png", models: ["gpt-4.1"], name: "openai" },
    { icon: "https://cdn.example.test/anthropic.png", models: ["claude-sonnet"], name: "anthropic" }
  ];

  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={[{ enabled: true, id: "account", size: "4:2", type: "account-balance", variant: "cards" }]}
      providerAccounts={accountSnapshots()}
      refreshProviderAccounts={() => undefined}
      setUsageRange={() => undefined}
      usageFilters={{
        modelFilter: "",
        providerFilter: "",
        providers,
        setModelFilter: () => undefined,
        setProviderFilter: () => undefined
      }}
      usageRange="30d"
      usageStats={usageStats("30d")}
    />
  );

  assert.match(html, /src="https:\/\/cdn\.example\.test\/openai\.png"/);
  assert.match(html, /src="https:\/\/cdn\.example\.test\/anthropic\.png"/);
});

test("OverviewView prioritizes Codex manual resets before folded balance meters", () => {
  const resetAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
  const resetEffectiveAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const codexAccount: ProviderAccountSnapshot = {
    meters: [
      {
        id: "codex_primary_quota",
        kind: "quota",
        label: "Primary quota",
        limit: 100,
        remaining: 96,
        resetAt,
        unit: "%",
        window: "5h"
      },
      {
        id: "codex_secondary_quota",
        kind: "quota",
        label: "Secondary quota",
        limit: 100,
        remaining: 68,
        resetAt,
        unit: "%",
        window: "weekly"
      },
      {
        id: "codex_individual_limit",
        kind: "quota",
        label: "Individual limit",
        limit: 100,
        remaining: 42,
        resetAt,
        unit: "credits",
        window: "monthly"
      },
      {
        id: "codex_credit_balance",
        kind: "balance",
        label: "Credit balance",
        remaining: 0,
        unit: "credits"
      },
      {
        id: "codex_manual_resets",
        kind: "requests",
        label: "Manual resets",
        details: [
          {
            description: "Reset all active Codex rate limits.",
            effectiveAt: resetEffectiveAt,
            expiresAt: resetAt,
            id: "reset-1",
            label: "Full reset"
          }
        ],
        remaining: 2,
        resetAt,
        unit: "resets",
        window: "manual-reset"
      }
    ],
    provider: "Codex API",
    source: "http-json",
    status: "ok",
    updatedAt: new Date().toISOString()
  };

  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={[{ enabled: true, id: "account", size: "4:2", type: "account-balance", variant: "cards" }]}
      providerAccounts={[codexAccount]}
      refreshProviderAccounts={() => undefined}
      setUsageRange={() => undefined}
      usageRange="30d"
      usageStats={usageStats("30d")}
    />
  );

  assert.match(html, /Weekly quota/);
  assert.match(html, /5h quota/);
  assert.match(html, /tray-quota-branch/);
  assert.match(html, /Manual resets/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /aria-label="Expand Manual resets/);
  assert.doesNotMatch(html, /Effective/);
  assert.doesNotMatch(html, /Expires/);
  assert.doesNotMatch(html, /Full reset/);
  assert.match(html, /expires in/);
  assert.match(html, /2 resets/);
  assert.doesNotMatch(html, /Credit balance/);
});

test("OverviewView does not render an outer progress bar for Codex manual resets", () => {
  const resetAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
  const resetEffectiveAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const codexAccount: ProviderAccountSnapshot = {
    meters: [
      {
        id: "codex_manual_resets",
        kind: "requests",
        label: "Manual resets",
        details: [
          {
            effectiveAt: resetEffectiveAt,
            expiresAt: resetAt,
            id: "reset-1",
            label: "Full reset"
          }
        ],
        remaining: 2,
        resetAt,
        unit: "resets",
        window: "manual-reset"
      }
    ],
    provider: "Codex API",
    source: "http-json",
    status: "ok",
    updatedAt: new Date().toISOString()
  };

  const html = renderToStaticMarkup(
    <OverviewView
      overviewWidgets={[{ enabled: true, id: "account", size: "4:2", type: "account-balance", variant: "cards" }]}
      providerAccounts={[codexAccount]}
      refreshProviderAccounts={() => undefined}
      setUsageRange={() => undefined}
      usageRange="30d"
      usageStats={usageStats("30d")}
    />
  );

  assert.match(html, /Manual resets/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /style="width:[^"]*%"/);
  assert.doesNotMatch(html, /Full reset/);
});

test("provider account meter values localize textual units", () => {
  const value = formatProviderAccountMeterValue(
    {
      id: "codex_manual_resets",
      kind: "requests",
      label: "Manual resets",
      remaining: 0,
      unit: "resets"
    },
    (unit) => appCopy.zh.text[unit] ?? unit
  );

  assert.equal(value, `0 ${appCopy.zh.text.resets}`);
});

test("provider account reset credit detail progress uses each validity window", () => {
  const effectiveAt = "2026-07-01T00:00:00.000Z";
  const expiresAt = "2026-07-11T00:00:00.000Z";

  assert.equal(providerAccountMeterDetailValidityProgress({
    effectiveAt,
    expiresAt
  }, Date.parse("2026-07-06T00:00:00.000Z")), 50);
  assert.equal(providerAccountMeterDetailValidityProgress({
    effectiveAt,
    expiresAt
  }, Date.parse("2026-06-30T00:00:00.000Z")), 100);
  assert.equal(providerAccountMeterDetailValidityProgress({
    effectiveAt,
    expiresAt
  }, Date.parse("2026-07-12T00:00:00.000Z")), 0);
  assert.equal(providerAccountMeterDetailValidityProgress({
    effectiveAt: expiresAt,
    expiresAt
  }, Date.parse("2026-07-06T00:00:00.000Z")), undefined);
});

test("OverviewView follows the matching Tray account style and distinguishes quota from balance", () => {
  for (const variant of ["bar", "compact", "ring", "arc", "stacked"] as const) {
    const html = renderToStaticMarkup(
      <AppI18nContext.Provider value={appCopy.zh}>
        <OverviewView
          overviewWidgets={[{ enabled: true, id: "account", size: "4:2", type: "account-balance", variant: "cards" }]}
          trayWidgets={[
            { id: "all", type: "account", variant: "bar" },
            { id: "specific", type: "account", accountProviders: ["openai::primary"], variant }
          ]}
          providerAccounts={accountSnapshots()}
          setUsageRange={() => undefined}
          usageRange="30d"
          usageStats={usageStats("30d")}
        />
      </AppI18nContext.Provider>
    );
    assert.ok(html.includes(`data-account-variant="${variant}"`));
    assert.match(html, /data-account-variant="bar"/);
    assert.match(html, /周额度.*62%.*5 小时额度.*42%/s);
    assert.match(html, /tray-balance-amount/);
    assert.match(html, /\$88/);
    assert.doesNotMatch(html, /\$12\.34|310 请求/);
  }
});

test("a weekly-only Codex account shows quota and reset credits without usage statistics", () => {
  const account: ProviderAccountSnapshot = {
    provider: "Codex API", source: "http-json", status: "warning", updatedAt: new Date().toISOString(),
    meters: [
      { id: "codex_primary_quota", kind: "quota", label: "Weekly quota", window: "weekly", remaining: 7,
        limit: 100, unit: "%", resetAt: new Date(Date.now() + 37 * 3600000).toISOString() },
      { id: "codex_secondary_quota", kind: "quota", label: "Secondary quota", window: "secondary", limit: 100, unit: "%" },
      { id: "codex_manual_resets", kind: "requests", label: "Manual resets", remaining: 1, unit: "resets" },
      { id: "codex_lifetime_tokens", kind: "tokens", label: "Lifetime tokens", used: 724, unit: "tokens" },
      { id: "codex_peak_daily_tokens", kind: "tokens", label: "Peak daily tokens", used: 0, unit: "tokens", window: "daily" }
    ]
  };
  for (const variant of ["bar", "compact", "ring", "arc", "stacked"] as const) {
    const html = renderToStaticMarkup(
      <AppI18nContext.Provider value={appCopy.zh}>
        <OverviewView overviewWidgets={[{ enabled: true, id: "account", size: "4:2", type: "account-balance", variant: "cards" }]}
          trayWidgets={[{ id: "codex", type: "account", variant }]} providerAccounts={[account]}
          setUsageRange={() => undefined} usageRange="30d" usageStats={usageStats("30d")} />
      </AppI18nContext.Provider>
    ).split('data-provider-account-grid="true"')[1];
    assert.match(html, /周额度.*37h/);
    assert.match(html, />7%</);
    assert.match(html, /1 张/);
    assert.doesNotMatch(html, /累计 Token|日峰值 Token|Lifetime tokens|Peak daily tokens|>724</);
    assert.doesNotMatch(html, /5 小时额度|副额度|tray-quota-branch|data-layer="inner"|>—</);
  }
});
