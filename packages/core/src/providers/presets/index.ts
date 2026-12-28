import { anthropicProviderPreset } from "@miwu/core/providers/presets/anthropic/index";
import { bailianProviderPreset } from "@miwu/core/providers/presets/bailian/index";
import { claudeApiProviderPreset } from "@miwu/core/providers/presets/claudeapi/index";
import { code0ProviderPreset } from "@miwu/core/providers/presets/code0/index";
import { deepSeekProviderPreset } from "@miwu/core/providers/presets/deepseek/index";
import { fennoProviderPreset } from "@miwu/core/providers/presets/fenno/index";
import { geminiProviderPreset } from "@miwu/core/providers/presets/gemini/index";
import { infistarAiProviderPreset } from "@miwu/core/providers/presets/infistar-ai/index";
import { kimiCodingProviderPreset } from "@miwu/core/providers/presets/kimi-coding/index";
import { minimaxChinaProviderPreset, minimaxGlobalProviderPreset } from "@miwu/core/providers/presets/minimax/index";
import { mistralProviderPreset } from "@miwu/core/providers/presets/mistral/index";
import { moonshotChinaProviderPreset, moonshotGlobalProviderPreset } from "@miwu/core/providers/presets/moonshot/index";
import { nvidiaProviderPreset } from "@miwu/core/providers/presets/nvidia/index";
import { openCodeGoProviderPreset } from "@miwu/core/providers/presets/opencode-go/index";
import { openaiProviderPreset } from "@miwu/core/providers/presets/openai/index";
import { openRouterProviderPreset } from "@miwu/core/providers/presets/openrouter/index";
import { qiniuAiProviderPreset } from "@miwu/core/providers/presets/qiniu-ai/index";
import { runApiProviderPreset } from "@miwu/core/providers/presets/runapi/index";
import { siliconFlowProviderPreset } from "@miwu/core/providers/presets/siliconflow/index";
import { teamoRouterProviderPreset } from "@miwu/core/providers/presets/teamorouter/index";
import { unity2ProviderPreset } from "@miwu/core/providers/presets/unity2/index";
import {
  xiaomiMimoProviderPreset,
  xiaomiMimoTokenPlanChinaProviderPreset,
  xiaomiMimoTokenPlanEuropeProviderPreset,
  xiaomiMimoTokenPlanSingaporeProviderPreset
} from "@miwu/core/providers/presets/xiaomi/index";
import { yApiProviderPreset } from "@miwu/core/providers/presets/y-api/index";
import { zaiGlobalCodingProviderPreset } from "@miwu/core/providers/presets/zai-global-coding/index";
import { zaiGlobalGeneralProviderPreset } from "@miwu/core/providers/presets/zai-global-general/index";
import { zhipuCnCodingProviderPreset } from "@miwu/core/providers/presets/zhipu-cn-coding/index";
import { zhipuCnGeneralProviderPreset } from "@miwu/core/providers/presets/zhipu-cn-general/index";
import {
  findProviderPresetByBaseUrlInList,
  findProviderPresetInList,
  primaryProviderPresetEndpoint,
  providerApiKeySafetyIssueInList,
  providerEndpointCanReceiveProviderApiKeyInList,
  providerIdentitySafetyIssueInList,
  providerPresetMatchesBaseUrl
} from "@miwu/core/providers/presets/utils";
import type { ProviderIdentitySafetyIssue, ProviderPreset } from "@miwu/core/providers/presets/types";

export const providerPresets: ProviderPreset[] = [
  openaiProviderPreset,
  anthropicProviderPreset,
  geminiProviderPreset,
  openRouterProviderPreset,
  nvidiaProviderPreset,
  openCodeGoProviderPreset,
  deepSeekProviderPreset,
  xiaomiMimoProviderPreset,
  xiaomiMimoTokenPlanChinaProviderPreset,
  xiaomiMimoTokenPlanSingaporeProviderPreset,
  xiaomiMimoTokenPlanEuropeProviderPreset,
  kimiCodingProviderPreset,
  zhipuCnCodingProviderPreset,
  zhipuCnGeneralProviderPreset,
  zaiGlobalCodingProviderPreset,
  zaiGlobalGeneralProviderPreset,
  minimaxGlobalProviderPreset,
  minimaxChinaProviderPreset,
  mistralProviderPreset,
  moonshotChinaProviderPreset,
  moonshotGlobalProviderPreset,
  bailianProviderPreset,
  siliconFlowProviderPreset,
  qiniuAiProviderPreset,
  fennoProviderPreset,
  infistarAiProviderPreset,
  runApiProviderPreset,
  teamoRouterProviderPreset,
  unity2ProviderPreset,
  code0ProviderPreset,
  claudeApiProviderPreset,
  yApiProviderPreset
];

export function getProviderPresets(): ProviderPreset[] {
  return JSON.parse(JSON.stringify(providerPresets)) as ProviderPreset[];
}

export function findProviderPreset(id: string | undefined): ProviderPreset | undefined {
  return findProviderPresetInList(providerPresets, id);
}

export function findProviderPresetByBaseUrl(baseUrl: string): ProviderPreset | undefined {
  return findProviderPresetByBaseUrlInList(providerPresets, baseUrl);
}

export { primaryProviderPresetEndpoint, providerPresetMatchesBaseUrl };

export function providerIdentitySafetyIssue(input: {
  baseUrl: string;
  name?: string;
  presetId?: string;
}): ProviderIdentitySafetyIssue | undefined {
  return providerIdentitySafetyIssueInList(providerPresets, input);
}

export function providerApiKeySafetyIssue(input: {
  apiKey?: string;
  baseUrl: string;
  name?: string;
  presetId?: string;
}): ProviderIdentitySafetyIssue | undefined {
  return providerApiKeySafetyIssueInList(providerPresets, input);
}

export function providerEndpointCanReceiveProviderApiKey(input: {
  apiKey?: string;
  endpoint: string;
  providerName?: string;
  providerPresetId?: string;
}): ProviderIdentitySafetyIssue | undefined {
  return providerEndpointCanReceiveProviderApiKeyInList(providerPresets, input);
}
