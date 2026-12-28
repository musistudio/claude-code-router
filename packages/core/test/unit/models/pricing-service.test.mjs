import assert from "node:assert/strict";
import test from "node:test";
import {
  estimateUsageCostUsd,
  estimateUsageCostUsdFromLoadedCatalog,
  providerModelPricingForUsage
} from "@miwu/core/models/pricing-service.ts";

const pricing = {
  cacheReadUsdPerMillionTokens: 0.5,
  cacheWriteUsdPerMillionTokens: 3,
  inputUsdPerMillionTokens: 2,
  outputUsdPerMillionTokens: 8
};

test("custom model pricing is used without loading the remote catalog", async () => {
  const input = {
    cacheReadTokens: 250000,
    cacheWriteTokens: 100000,
    inputTokens: 1000000,
    model: "custom-model",
    outputTokens: 500000,
    pricing,
    provider: "Custom"
  };

  assert.deepEqual(await estimateUsageCostUsd(input), {
    amountUsd: 6.425,
    model: "custom-model",
    source: "custom"
  });
  assert.deepEqual(estimateUsageCostUsdFromLoadedCatalog(input), {
    amountUsd: 6.425,
    model: "custom-model",
    source: "custom"
  });
});

test("custom pricing requires both input and output prices", async () => {
  const result = estimateUsageCostUsdFromLoadedCatalog({
    inputTokens: 1000,
    model: "custom-model",
    pricing: { inputUsdPerMillionTokens: 2 },
    provider: "Custom"
  });

  assert.equal(result, undefined);
});

test("custom pricing applies separate 5m and 1h cache-write rates", () => {
  const result = estimateUsageCostUsdFromLoadedCatalog({
    cacheWrite1hTokens: 40000,
    cacheWrite5mTokens: 60000,
    cacheWriteTokens: 120000,
    model: "custom-model",
    pricing: {
      cacheWrite1hUsdPerMillionTokens: 6,
      cacheWrite5mUsdPerMillionTokens: 3,
      inputUsdPerMillionTokens: 2,
      outputUsdPerMillionTokens: 8
    },
    provider: "Custom"
  });

  assert.ok(Math.abs((result?.amountUsd ?? 0) - 0.48) < 1e-12);
  assert.equal(result?.model, "custom-model");
  assert.equal(result?.source, "custom");
});

test("provider model pricing lookup is case-insensitive and accepts a full selector", () => {
  const config = {
    Providers: [{
      modelMetadata: {
        "Custom-Model": { pricing },
        "Vendor/some-model": { pricing }
      },
      models: ["Custom-Model", "Vendor/some-model"],
      name: "Custom"
    }]
  };

  assert.deepEqual(providerModelPricingForUsage(config, "custom", "CUSTOM/Custom-Model"), pricing);
  assert.deepEqual(
    providerModelPricingForUsage(config, "custom", "custom::openai_chat_completions/Custom-Model"),
    pricing
  );
  assert.deepEqual(
    providerModelPricingForUsage(
      config,
      "custom",
      "custom::openai_chat_completions::cred:main/Custom-Model"
    ),
    pricing
  );
  assert.deepEqual(
    providerModelPricingForUsage(config, "custom", "custom::anthropic_messages/Vendor/some-model"),
    pricing
  );
  assert.equal(providerModelPricingForUsage(config, "custom", "my-alias"), undefined);
  assert.equal(providerModelPricingForUsage(config, "other", "custom-model"), undefined);
});

test("RestAI billing uses the physical provider rate and preserves explicit zero prices", () => {
  const config = { Providers: [{ name: "custom", type: "openai_responses", models: ["free", "paid"],
    billing: { byModel: { free: { inputPerMillionUsd: "0", outputPerMillionUsd: 0 } } } }] };
  const rates = { rates: { openai: { inputPerMillionUsd: 1, outputPerMillionUsd: 4 } } };
  for (const [model, expected] of [["free", 0], ["paid", 0.0005]]) {
    const pricing = providerModelPricingForUsage(config, "custom", model, "openai_responses", rates);
    const estimate = estimateUsageCostUsdFromLoadedCatalog({ model, inputTokens: 100, outputTokens: 100, pricing });
    assert.equal(estimate?.source, "custom");
    assert.ok(Math.abs(estimate.amountUsd - expected) < 1e-12);
  }
});

test("RestAI restores progressive billing after serialization, including cache tiers and the base rate above the last band", async () => {
  const config = { Providers: [{ name: "custom", type: "openai_responses", models: ["tiered"],
    billing: { default: { inputPerMillionUsd: 8, tiers: {
      input: [{ upToTokens: 200, perMillionUsd: "4" }, { upToTokens: 100, perMillionUsd: 2 }],
      output: [{ perMillionUsd: 3 }, { upToTokens: 20, perMillionUsd: 0 }],
      cacheRead: [{ perMillionUsd: 1 }],
      cacheWrite: [{ upToTokens: 50, perMillionUsd: 5 }, { perMillionUsd: 6 }]
    } } } }] };
  const pricing = JSON.parse(JSON.stringify(providerModelPricingForUsage(config, "custom", "tiered")));
  const input = { pricing, model: "tiered", inputTokens: 250, outputTokens: 40, cacheReadTokens: 50,
    cacheWrite5mTokens: 40, cacheWrite1hTokens: 60 };
  const expected = (100 * 2 + 100 * 4 + 50 * 8 + 20 * 3 + 50 + 50 * 5 + 50 * 6) / 1e6;
  for (const estimate of [await estimateUsageCostUsd(input), estimateUsageCostUsdFromLoadedCatalog(input)]) {
    assert.equal(estimate.source, "custom");
    assert.ok(Math.abs(estimate.amountUsd - expected) < 1e-12);
  }
});
