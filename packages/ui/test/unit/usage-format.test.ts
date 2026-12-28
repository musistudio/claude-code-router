import assert from "node:assert/strict";
import test from "node:test";
import { formatLogTokenSummary, logRequestModel, logResponseModel } from "@miwu/ui/pages/home/shared/logs.ts";
import { formatCompactNumber, formatPercentFixed, formatUsdCost as formatHomeUsdCost, shareConversationText } from "@miwu/ui/pages/home/shared/usage.ts";
import { formatUsdCost as formatTrayUsdCost } from "@miwu/ui/pages/tray/shared.tsx";
import type { AgentAnalysisSnapshot, RequestLogEntry } from "@miwu/core/contracts/app.ts";

test("sharing identical conversation text preserves message metadata and legacy turns without mutating bridge data", () => {
  const content = "同一段历史消息".repeat(40);
  const message = Object.freeze({ content, role: "system", id: "m1", truncated: false });
  const duplicate = Object.freeze({ ...message, role: "user", id: "m2", truncated: true });
  const other = Object.freeze({ ...message, content: content + " ", id: "m3" });
  const conversation = Object.freeze([
    Object.freeze({ messages: Object.freeze([message, duplicate, other]), user: duplicate }),
    Object.freeze({ assistant: message })
  ]);
  const snapshot = { selectedSession: { conversation } } as unknown as AgentAnalysisSnapshot;
  assert.deepEqual(shareConversationText(snapshot), snapshot);
});

test("formatCompactNumber can be bound to the UI language locale", () => {
  assert.equal(formatCompactNumber(123456, "en-US"), "123.5K");
  assert.equal(formatCompactNumber(123456, "zh-CN"), "12.3万");
});

test("reused number formats keep locale, precision, and notation independent", () => {
  for (const locale of [undefined, "en-US", "zh-CN", ["fr-FR", "de-DE"], "en-US"]) {
    for (const value of [999.9, 1000.1, 9999.9, 10000, 12.9, 12345.6, 1200.5]) {
      assert.equal(formatCompactNumber(value, locale), new Intl.NumberFormat(locale, {
        maximumFractionDigits: value >= 1000 ? 1 : 0,
        notation: value >= 10000 ? "compact" : "standard"
      }).format(value));
    }
  }
  for (const value of [100, 99.99, 123.4, 0.01]) {
    const digits = value >= 100 ? 0 : 2;
    assert.equal(formatHomeUsdCost(value), new Intl.NumberFormat(undefined, {
      currency: "USD", style: "currency", maximumFractionDigits: digits, minimumFractionDigits: digits
    }).format(value));
  }
});

test("formatUsdCost formats large values without conflicting fraction digits", () => {
  assert.doesNotThrow(() => formatHomeUsdCost(100));
  assert.doesNotThrow(() => formatTrayUsdCost(100));
  assert.doesNotMatch(formatHomeUsdCost(123.45), /[.,]45/);
  assert.doesNotMatch(formatTrayUsdCost(123.45), /[.,]45/);
});

test("formatPercentFixed keeps two decimal places for ratios", () => {
  assert.equal(formatPercentFixed(0.375), "37.50%");
  assert.equal(formatPercentFixed(0), "0.00%");
  assert.equal(formatPercentFixed(1), "100.00%");
});

test("formatLogTokenSummary uses the provided locale for token counts", () => {
  const entry: RequestLogEntry = {
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    client: "test",
    costUsd: 0,
    createdAt: "2026-06-30T00:00:00.000Z",
    credentialChain: [],
    credentialSaturated: false,
    durationMs: 10,
    id: 1,
    inputTokens: 123456,
    isStream: false,
    method: "POST",
    model: "test-model",
    ok: true,
    outputTokens: 12000,
    path: "/v1/messages",
    provider: "test-provider",
    reasoningTokens: 0,
    requestBody: { encoding: "utf8", text: "" },
    requestHeaders: {},
    requestId: "req_test",
    retryAttempts: [],
    responseHeaders: {},
    statusCode: 200,
    totalTokens: 135456,
    url: "https://example.test/v1/messages"
  };
  const translate = (value: string) => value;

  assert.equal(formatLogTokenSummary(entry, translate, "en-US"), "123.5K 入  12K 出");
  assert.equal(formatLogTokenSummary(entry, translate, "zh-CN"), "12.3万 入  1.2万 出");
});

test("request log model summaries stay stable without list body text", () => {
  const entry: RequestLogEntry = {
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    client: "test",
    createdAt: "2026-07-20T00:00:00.000Z",
    credentialChain: [],
    credentialSaturated: false,
    durationMs: 10,
    id: 1,
    inputTokens: 0,
    isStream: true,
    method: "POST",
    model: "legacy-model",
    ok: true,
    outputTokens: 0,
    path: "/v1/messages",
    provider: "test-provider",
    reasoningTokens: 0,
    requestedModel: "request-model",
    requestBody: { encoding: "utf8", sizeBytes: 128, text: "", truncated: false },
    requestHeaders: {},
    requestId: "req_models",
    resolvedModel: "resolved-model",
    responseHeaders: {},
    responseModel: "response-model",
    retryAttempts: [],
    statusCode: 200,
    totalTokens: 0,
    url: "https://example.test/v1/messages"
  };

  assert.equal(logRequestModel(entry), "request-model");
  assert.equal(logResponseModel(entry), "response-model");
  assert.equal(logResponseModel({ ...entry, responseModel: "" }), "resolved-model");
});
