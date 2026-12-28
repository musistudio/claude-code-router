import {
  BUILTIN_FUSION_VISION_TOOL_NAME,
  BUILTIN_FUSION_GROK_MEDIA_TOOL_NAME,
  GROK_MEDIA_FUSION_TOOL_NAMES,
  BUILTIN_FUSION_IMAGE_GENERATION_TOOL_NAME,
  GROK_MEDIA_IMAGE_GENERATE_TOOL_NAME,
  GROK_MEDIA_IMAGE_EDIT_TOOL_NAME,
  MEDIA_IMAGE_GENERATE_TOOL_PREFIX,
  MEDIA_IMAGE_EDIT_TOOL_PREFIX,
  BUILTIN_FUSION_VIDEO_GENERATION_TOOL_NAME,
  GROK_MEDIA_VIDEO_START_TOOL_NAME,
  GROK_MEDIA_JOB_GET_TOOL_NAME,
  GROK_MEDIA_JOB_CANCEL_TOOL_NAME,
  MEDIA_VIDEO_START_TOOL_PREFIX,
  MEDIA_JOB_GET_TOOL_PREFIX,
  MEDIA_JOB_CANCEL_TOOL_PREFIX,
  BUILTIN_FUSION_WEB_SEARCH_TOOL_NAME,
  type VirtualModelProfileConfig
} from "@miwu/core/contracts/app";

export const legacyUnimcpPackageName = "@musistudio/unimcp";
export const legacyUnimcpServerName = "unimcp";

export function normalizeFusionToolName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === legacyUnimcpPackageName || trimmed === legacyUnimcpServerName) {
    return BUILTIN_FUSION_VISION_TOOL_NAME;
  }
  return trimmed;
}

export function isFusionToolName(name: string): boolean {
  return Boolean(normalizeFusionToolName(name));
}

export function isBuiltInFusionToolName(name: string): boolean {
  const normalized = normalizeFusionToolName(name);
  return isFusionVisionToolName(normalized) || isFusionWebSearchToolName(normalized) || isFusionImageGenerationToolName(normalized) || isFusionVideoGenerationToolName(normalized) || isGrokMediaFusionToolName(normalized);
}

export function isGrokMediaFusionToolName(name: string): boolean {
  const normalized = normalizeFusionToolName(name);
  return normalized === BUILTIN_FUSION_GROK_MEDIA_TOOL_NAME || (GROK_MEDIA_FUSION_TOOL_NAMES as readonly string[]).includes(normalized);
}

export function isFusionImageGenerationToolName(name: string): boolean {
  const normalized = normalizeFusionToolName(name);
  return normalized === BUILTIN_FUSION_IMAGE_GENERATION_TOOL_NAME ||
    normalized === GROK_MEDIA_IMAGE_GENERATE_TOOL_NAME ||
    normalized === GROK_MEDIA_IMAGE_EDIT_TOOL_NAME ||
    normalized.startsWith(`${MEDIA_IMAGE_GENERATE_TOOL_PREFIX}_`) ||
    normalized.startsWith(`${MEDIA_IMAGE_EDIT_TOOL_PREFIX}_`);
}

export function isFusionVideoGenerationToolName(name: string): boolean {
  const normalized = normalizeFusionToolName(name);
  return normalized === BUILTIN_FUSION_VIDEO_GENERATION_TOOL_NAME ||
    normalized === GROK_MEDIA_VIDEO_START_TOOL_NAME ||
    normalized === GROK_MEDIA_JOB_GET_TOOL_NAME ||
    normalized === GROK_MEDIA_JOB_CANCEL_TOOL_NAME ||
    normalized.startsWith(`${MEDIA_VIDEO_START_TOOL_PREFIX}_`) ||
    normalized.startsWith(`${MEDIA_JOB_GET_TOOL_PREFIX}_`) ||
    normalized.startsWith(`${MEDIA_JOB_CANCEL_TOOL_PREFIX}_`);
}

export function virtualModelProfilesUseMediaTools(profiles: VirtualModelProfileConfig[]): boolean {
  return profiles.some((profile) => profile.enabled !== false && profile.tools?.some((tool) =>
    isFusionImageGenerationToolName(tool.name) || isFusionVideoGenerationToolName(tool.name) || isGrokMediaFusionToolName(tool.name)
  ));
}

export function isFusionVisionToolName(name: string): boolean {
  const normalized = normalizeFusionToolName(name);
  return normalized === BUILTIN_FUSION_VISION_TOOL_NAME || normalized.startsWith(`${BUILTIN_FUSION_VISION_TOOL_NAME}_`);
}

export function isFusionWebSearchToolName(name: string): boolean {
  const normalized = normalizeFusionToolName(name);
  return normalized === BUILTIN_FUSION_WEB_SEARCH_TOOL_NAME ||
    normalized.startsWith(`${BUILTIN_FUSION_WEB_SEARCH_TOOL_NAME}_`) ||
    normalized.endsWith(`_${BUILTIN_FUSION_WEB_SEARCH_TOOL_NAME}`) ||
    normalized.includes("search_web");
}
