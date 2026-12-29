import assert from "node:assert/strict";
import test from "node:test";

test("#1819 verified endpoints outrank synthesized presets while explicit choices win", () => {
  const preset = { type: "openai_chat_completions", baseUrl: "https://example.test/api/compatible", source: "preset" };
  const detected = { type: "openai_chat_completions", baseUrl: "https://example.test/api/v3", source: "detected" };
  const manual = { type: "openai_chat_completions", baseUrl: "https://example.test/manual" };
  for (const capabilities of [[preset, detected], [detected, preset]]) {
    assert.deepEqual(normalizedProviderCapabilities({ name: "custom", models: ["model"], capabilities }), [detected]);
  }
  assert.deepEqual(normalizedProviderCapabilities({ name: "custom", models: ["model"], capabilities: [preset, detected, manual] }), [manual]);
});
import {
  normalizeProviderPresetCapabilitiesForTest
} from "@miwu/core/config/config.ts";
import {
  findProviderPresetByBaseUrlInList,
  findProviderPresetByIdentityInList,
  providerApiKeySafetyIssueInList,
  providerEndpointCanReceiveProviderApiKeyInList,
  providerIdentitySafetyIssueInList,
  providerPresetMatchesBaseUrl
} from "@miwu/core/providers/presets/utils.ts";
import {
  fennoProviderPreset
} from "@miwu/core/providers/presets/fenno/index.ts";
import {
  infistarAiProviderPreset
} from "@miwu/core/providers/presets/infistar-ai/index.ts";
import {
  moonshotChinaProviderPreset,
  moonshotGlobalProviderPreset
} from "@miwu/core/providers/presets/moonshot/index.ts";
import {
  nvidiaProviderPreset
} from "@miwu/core/providers/presets/nvidia/index.ts";
import {
  openCodeGoProviderPreset
} from "@miwu/core/providers/presets/opencode-go/index.ts";
import {
  providerPresets
} from "@miwu/core/providers/presets/index.ts";
import {
  normalizedProviderCapabilities,
  providerCapabilityForClientProtocol
} from "@miwu/core/providers/runtime-topology.ts";
import {
  qiniuAiProviderPreset
} from "@miwu/core/providers/presets/qiniu-ai/index.ts";
import {
  unity2ProviderPreset
} from "@miwu/core/providers/presets/unity2/index.ts";
import {
  xiaomiMimoProviderPreset,
  xiaomiMimoTokenPlanChinaProviderPreset,
  xiaomiMimoTokenPlanEuropeProviderPreset,
  xiaomiMimoTokenPlanSingaporeProviderPreset
} from "@miwu/core/providers/presets/xiaomi/index.ts";

const openAiPreset = {
  aliases: ["OpenAI", "ChatGPT"],
  endpoints: [{ baseUrl: "https://api.openai.com/v1", protocols: ["openai_chat_completions"] }],
  id: "openai",
  name: "OpenAI",
  officialApiKeyPatterns: [{ source: "^sk-openai-" }]
};

const anthropicPreset = {
  aliases: ["Claude"],
  endpoints: [{ baseUrl: "https://api.anthropic.com", protocols: ["anthropic_messages"] }],
  id: "anthropic",
  name: "Anthropic",
  officialApiKeyPatterns: [{ source: "^sk-ant-" }]
};

const presets = [openAiPreset, anthropicPreset];
const moonshotPresets = [moonshotChinaProviderPreset, moonshotGlobalProviderPreset];

test("preset URL lookup respects live endpoint edits, list priority and URL authority boundaries", () => {
  const endpoint = { baseUrl: "https://API.Example.com:443/proxy/v1/", protocols: ["openai_responses"] };
  const first = { ...openAiPreset, endpoints: [endpoint] };
  const second = { ...anthropicPreset, endpoints: [{ ...endpoint }] };
  const list = [first, second];
  const find = value => findProviderPresetByBaseUrlInList(list, value);
  const candidate = "https://user:pass@api.example.com/proxy/v1/responses?token=test#part";
  assert.equal(find(candidate), first);
  endpoint.baseUrl = "https://api.example.com/proxy/v10";
  assert.equal(find(candidate), second);
  endpoint.baseUrl = "https://api.example.com/proxy";
  assert.equal(find(candidate), first);
  list.reverse();
  assert.equal(find(candidate), second);
  for (const input of [
    "https://api.example.com.evil.test/proxy/v1", "https://api.example.com:8443/proxy",
    "https://api.example.com@evil.test/proxy", "http://api.example.com/proxy", "https://api.example.com/proxy2"
  ]) assert.equal(find(input), undefined);
});

test("filtered capabilities keep the first declaration order without restoring a failed locked protocol", () => {
  const baseUrl = "https://custom.example.org";
  const first = { type: "openai_responses", baseUrl, models: ["other"] };
  const second = { type: "anthropic_messages", baseUrl };
  const third = { ...first, models: ["ok"], source: "detected" };
  const provider = { baseUrl, models: ["ok", "other"], capabilities: [first, second, third] };
  assert.deepEqual(normalizedProviderCapabilities(provider, "ok"), [third, second]);
  provider.baseUrl = "https://integrate.api.nvidia.com/v1";
  assert.deepEqual(normalizedProviderCapabilities(provider, "ok"), []);
  provider.baseUrl = baseUrl;
  assert.deepEqual(normalizedProviderCapabilities(provider, "other"), [first, second]);
});

test("provider preset matching accepts endpoint subpaths but rejects different hosts", () => {
  const openRouterPreset = {
    aliases: ["openrouter"],
    endpoints: [{ baseUrl: "https://openrouter.ai/api/v1", protocols: ["openai_chat_completions"] }],
    id: "openrouter",
    name: "OpenRouter"
  };

  assert.equal(providerPresetMatchesBaseUrl(openAiPreset, "https://api.openai.com/v1/chat/completions"), true);
  assert.equal(providerPresetMatchesBaseUrl(openAiPreset, "https://api.openai.com"), true);
  assert.equal(providerPresetMatchesBaseUrl(openRouterPreset, "https://openrouter.ai/api"), true);
  assert.equal(providerPresetMatchesBaseUrl(openAiPreset, "https://proxy.example.com/v1"), false);
  assert.equal(findProviderPresetByBaseUrlInList(presets, "api.anthropic.com/v1/messages")?.id, "anthropic");
});

test("provider identity lookup normalizes aliases and punctuation", () => {
  assert.equal(findProviderPresetByIdentityInList(presets, "my ChatGPT gateway")?.id, "openai");
  assert.equal(findProviderPresetByIdentityInList(presets, "Claude Provider")?.id, "anthropic");
});

test("provider identity lookup prefers exact Kimi regional names over shared aliases", () => {
  assert.equal(findProviderPresetByIdentityInList(moonshotPresets, "Kimi API (Global)")?.id, "moonshot-global");
  assert.equal(findProviderPresetByIdentityInList(moonshotPresets, "Kimi API (China)")?.id, "moonshot");
});

test("sponsor provider presets expose requested endpoints and protocols", () => {
  assert.equal(fennoProviderPreset.websiteUrl, "https://api.fenno.ai/register?redirect=/purchase?tab=subscription%26group=16&aff=9HHHAB5QLAES");
  assert.deepEqual(fennoProviderPreset.endpoints[0]?.protocols, [
    "openai_chat_completions",
    "openai_responses",
    "anthropic_messages"
  ]);

  assert.equal(qiniuAiProviderPreset.websiteUrl, "https://s.qiniu.com/AVjMVf");
  assert.equal(providerPresetMatchesBaseUrl(qiniuAiProviderPreset, "https://api.qnaigc.com"), true);
  assert.equal(providerPresetMatchesBaseUrl(qiniuAiProviderPreset, "https://api.modelink.ai/v1/models"), false);
  assert.equal(providerPresetMatchesBaseUrl(qiniuAiProviderPreset, "https://api.qnaigc.com/bypass/openai/v1/responses"), true);
  assert.equal(providerPresetMatchesBaseUrl(qiniuAiProviderPreset, "https://api.qnaigc.com/bypass/vertex/v1/models/gemini-pro:generateContent"), true);
  assert.deepEqual(qiniuAiProviderPreset.endpoints.map((endpoint) => [endpoint.label, endpoint.baseUrl, endpoint.protocols]), [
    ["China mainland OpenAI", "https://api.qnaigc.com", ["openai_chat_completions"]],
    ["China mainland OpenAI Responses", "https://api.qnaigc.com/bypass/openai/v1", ["openai_responses"]],
    ["China mainland Anthropic", "https://api.qnaigc.com", ["anthropic_messages"]],
    ["China mainland Gemini Generate", "https://api.qnaigc.com/bypass/vertex/v1", ["gemini_generate_content"]]
  ]);
  assert.deepEqual(qiniuAiProviderPreset.endpoints[0]?.protocols, [
    "openai_chat_completions"
  ]);

  assert.equal(unity2ProviderPreset.websiteUrl, "https://unity2.ai/register?source=miwu");
  assert.equal(providerPresetMatchesBaseUrl(unity2ProviderPreset, "https://unity2.ai/v1/chat/completions"), true);
  assert.equal(providerPresetMatchesBaseUrl(unity2ProviderPreset, "https://api.unity2.ai/v1"), false);
  assert.deepEqual(unity2ProviderPreset.endpoints[0]?.protocols, [
    "openai_chat_completions"
  ]);

  assert.equal(providerPresets.find((preset) => preset.id === "infistar-ai"), infistarAiProviderPreset);
  assert.equal(infistarAiProviderPreset.name, "无限星河");
  assert.equal(infistarAiProviderPreset.websiteUrl, "https://www.infistar.cc/register?aff=MIWUMIWU&ref_source=link");
  assert.deepEqual(infistarAiProviderPreset.defaultModels, ["gpt-4o"]);
  assert.equal(providerPresetMatchesBaseUrl(infistarAiProviderPreset, "https://infistar.ai/v1/models"), true);
  assert.equal(providerPresetMatchesBaseUrl(infistarAiProviderPreset, "https://api.infistar.ai/v1"), false);
  assert.deepEqual(infistarAiProviderPreset.endpoints[0]?.protocols, [
    "openai_chat_completions"
  ]);
});

test("OpenCode Go preset resolves the official usage endpoint without matching Zen", () => {
  assert.equal(providerPresets.find((preset) => preset.id === "opencode-go"), openCodeGoProviderPreset);
  assert.deepEqual(openCodeGoProviderPreset.endpoints, [
    {
      baseUrl: "https://opencode.ai/zen/go/v1",
      protocols: [
        "openai_responses",
        "anthropic_messages",
        "openai_chat_completions",
        "gemini_generate_content"
      ],
      websiteUrl: "https://opencode.ai/docs/go/"
    }
  ]);
  assert.equal(providerPresetMatchesBaseUrl(openCodeGoProviderPreset, "https://opencode.ai/zen/go/v1"), true);
  assert.equal(providerPresetMatchesBaseUrl(openCodeGoProviderPreset, "https://opencode.ai/zen/go/v1/chat/completions"), true);
  assert.equal(providerPresetMatchesBaseUrl(openCodeGoProviderPreset, "https://opencode.ai/zen/v1"), false);

  const connector = openCodeGoProviderPreset.account?.connectors?.[0];
  assert.equal(openCodeGoProviderPreset.account?.enabled, true);
  assert.equal(connector?.type, "http-json");
  assert.equal(connector?.endpoint, "https://opencode.ai/zen/go/v1/usage");
  assert.deepEqual(connector?.mapping.meters, [
    {
      id: "opencode_go_5h",
      kind: "quota",
      label: "5h limit",
      limit: 100,
      remaining: "100 - $.usage.rolling.percent",
      resetAt: "$.usage.rolling.resetsAt",
      unit: "%",
      used: "$.usage.rolling.percent",
      window: "5h"
    },
    {
      id: "opencode_go_weekly",
      kind: "quota",
      label: "Weekly limit",
      limit: 100,
      remaining: "100 - $.usage.weekly.percent",
      resetAt: "$.usage.weekly.resetsAt",
      unit: "%",
      used: "$.usage.weekly.percent",
      window: "weekly"
    },
    {
      id: "opencode_go_monthly",
      kind: "quota",
      label: "Monthly limit",
      limit: 100,
      remaining: "100 - $.usage.monthly.percent",
      resetAt: "$.usage.monthly.resetsAt",
      unit: "%",
      used: "$.usage.monthly.percent",
      window: "monthly"
    }
  ]);
});

test("NVIDIA preset exposes the hosted NIM OpenAI-compatible endpoint", () => {
  assert.equal(providerPresets.find((preset) => preset.id === "nvidia"), nvidiaProviderPreset);
  assert.equal(nvidiaProviderPreset.websiteUrl, "https://build.nvidia.com/models");
  assert.deepEqual(nvidiaProviderPreset.defaultModels, [
    "nvidia/nemotron-3-super-120b-a12b",
    "nvidia/nemotron-3-ultra-550b-a55b"
  ]);
  assert.deepEqual(nvidiaProviderPreset.endpoints, [
    {
      baseUrl: "https://integrate.api.nvidia.com/v1",
      protocols: ["openai_chat_completions"]
    }
  ]);
  assert.equal(providerPresetMatchesBaseUrl(nvidiaProviderPreset, "https://integrate.api.nvidia.com/v1/chat/completions"), true);
  assert.equal(providerPresetMatchesBaseUrl(nvidiaProviderPreset, "https://build.nvidia.com/models"), false);
});

test("Xiaomi MiMo presets expose official Responses, Chat, and Anthropic endpoints", () => {
  const cases = [
    [
      xiaomiMimoProviderPreset,
      "https://api.xiaomimimo.com/v1",
      "https://api.xiaomimimo.com/anthropic"
    ],
    [
      xiaomiMimoTokenPlanChinaProviderPreset,
      "https://token-plan-cn.xiaomimimo.com/v1",
      "https://token-plan-cn.xiaomimimo.com/anthropic"
    ],
    [
      xiaomiMimoTokenPlanSingaporeProviderPreset,
      "https://token-plan-sgp.xiaomimimo.com/v1",
      "https://token-plan-sgp.xiaomimimo.com/anthropic"
    ],
    [
      xiaomiMimoTokenPlanEuropeProviderPreset,
      "https://token-plan-ams.xiaomimimo.com/v1",
      "https://token-plan-ams.xiaomimimo.com/anthropic"
    ]
  ];

  for (const [preset, openAiBaseUrl, anthropicBaseUrl] of cases) {
    assert.equal(providerPresets.find((candidate) => candidate.id === preset.id), preset);
    assert.deepEqual(preset.defaultModels, ["mimo-v2.5-pro", "mimo-v2.5"]);
    assert.deepEqual(preset.endpoints, [
      {
        baseUrl: openAiBaseUrl,
        label: "OpenAI",
        protocols: ["openai_responses", "openai_chat_completions"]
      },
      {
        baseUrl: anthropicBaseUrl,
        label: "Anthropic",
        protocols: ["anthropic_messages"]
      }
    ]);
    assert.equal(providerPresetMatchesBaseUrl(preset, `${openAiBaseUrl}/responses`), true);
    assert.equal(providerPresetMatchesBaseUrl(preset, `${anthropicBaseUrl}/v1/messages`), true);
  }
});

test("NVIDIA preset ignores stale Responses detection and converts Codex requests to Chat Completions", () => {
  const provider = {
    api_base_url: "https://integrate.api.nvidia.com/v1",
    capabilities: [
      {
        baseUrl: "https://integrate.api.nvidia.com/v1",
        source: "detected",
        type: "openai_chat_completions"
      },
      {
        baseUrl: "https://integrate.api.nvidia.com/v1",
        source: "detected",
        type: "openai_responses"
      }
    ],
    models: ["z-ai/glm-5.2"],
    name: "NVIDIA"
  };

  assert.deepEqual(normalizedProviderCapabilities(provider), [
    {
      baseUrl: "https://integrate.api.nvidia.com/v1",
      source: "detected",
      type: "openai_chat_completions"
    }
  ]);
  assert.equal(
    providerCapabilityForClientProtocol(provider, "openai_responses")?.type,
    "openai_chat_completions"
  );
});

test("NVIDIA config normalization removes a previously persisted Responses capability", () => {
  const provider = normalizeProviderPresetCapabilitiesForTest({
    api_base_url: "https://integrate.api.nvidia.com/v1",
    capabilities: [
      {
        baseUrl: "https://integrate.api.nvidia.com/v1",
        source: "detected",
        type: "openai_responses"
      }
    ],
    models: ["z-ai/glm-5.2"],
    name: "NVIDIA"
  });

  assert.deepEqual(provider.capabilities, [
    {
      baseUrl: "https://integrate.api.nvidia.com/v1",
      endpoint: undefined,
      source: "preset",
      type: "openai_chat_completions"
    }
  ]);
});

test("provider identity safety does not block branded third-party endpoints", () => {
  assert.equal(
    providerIdentitySafetyIssueInList(presets, {
      baseUrl: "http://127.0.0.1:3456/v1",
      name: "OpenAI local test"
    }),
    undefined
  );
  assert.equal(
    providerIdentitySafetyIssueInList(presets, {
      baseUrl: "https://proxy.example.com/v1",
      name: "OpenAI proxy"
    }),
    undefined
  );
});

test("provider identity safety does not block shared Kimi aliases", () => {
  assert.equal(
    providerIdentitySafetyIssueInList(moonshotPresets, {
      baseUrl: "https://api.moonshot.ai/anthropic",
      name: "Kimi API (Global)"
    }),
    undefined
  );
  assert.equal(
    providerIdentitySafetyIssueInList(moonshotPresets, {
      baseUrl: "https://api.moonshot.ai/v1",
      name: "Kimi API (China)"
    }),
    undefined
  );
  assert.equal(
    providerEndpointCanReceiveProviderApiKeyInList(moonshotPresets, {
      apiKey: "manifest-provider-api-key",
      endpoint: "https://api.moonshot.ai/v1/users/me/balance",
      providerName: "Kimi API (China)"
    }),
    undefined
  );
  assert.equal(
    providerIdentitySafetyIssueInList(moonshotPresets, {
      baseUrl: "https://proxy.example.com/v1",
      name: "Kimi API (Global)"
    }),
    undefined
  );
});

test("provider API key safety does not block official-looking keys on third-party endpoints", () => {
  assert.equal(
    providerApiKeySafetyIssueInList(presets, {
      apiKey: "sk-openai-test",
      baseUrl: "https://proxy.example.com/v1",
      name: "neutral proxy"
    }),
    undefined
  );
  assert.equal(
    providerApiKeySafetyIssueInList(presets, {
      apiKey: "sk-openai-test",
      baseUrl: "https://api.openai.com/v1"
    }),
    undefined
  );
  assert.equal(
    providerEndpointCanReceiveProviderApiKeyInList(presets, {
      apiKey: "sk-ant-test",
      endpoint: "https://proxy.example.com/anthropic",
      providerName: "Anthropic"
    }),
    undefined
  );
});
