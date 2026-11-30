import { defaultProviderAccountConfig, type ProviderPreset } from "@ccr/core/providers/presets/types";

export const coreWeaveProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["W&B Inference", "wandb inference"],
  endpoints: [
    {
      baseUrl: "https://api.inference.wandb.ai/v1",
      protocols: ["openai_chat_completions"]
    }
  ],
  id: "coreweave",
  name: "CoreWeave Serverless Inference",
  websiteUrl: "https://docs.coreweave.com/products/inference/serverless/api-reference"
};
