---
title: Fusion models
pageTitle: Fusion models
eyebrow: Fusion
lead: Combine a base model with capability models or tools, turning a stable text model into an enhanced model that can see images, search the web, or call tools.
---

## How Fusion works

Fusion keeps the base model's reasoning, writing, and coding behavior while adding missing capabilities. When needed, miwu (executed directly by the native RestAI gateway) invokes vision, web search, image/video generation, or custom MCP tools, brings the results into context, and lets the base model produce the final answer.

In **Workspace → Configuration**, add or wire tools directly from the **Tools** column on the routing canvas, or click **Attach tools** inside any **Model Inspector**. When mounting tools from a route or model, you can bind them to **This route**, **Current agent**, or **All references**, and detach back to the base model at any time.

Saved Fusion models appear like regular models across routing and Agent profiles and can also be exported or shared as [Recipes](/en/configuration/recipes/).

## Capabilities

- **[Built-in vision](/en/fusion/vision/)**: give a non-multimodal model visual ability, for example `GLM-5.2 + GLM-5V-Turbo = GLM-5.2V`.
- **[Built-in web search](/en/fusion/web-search/)**: give a model live retrieval capability and bring fresh information into context.
- **[Image generation tool](/en/fusion/image-generation/)**: let a Fusion model generate images or edit local image inputs.
- **[Video generation tool](/en/fusion/video-generation/)**: let a Fusion model submit text-to-video, image-to-video, or reference-to-video jobs.
- **[Custom MCP tool](/en/fusion/mcp-tool/)**: wrap local scripts, internal systems, or remote services as model-callable tools.

## Composition examples

Use names that make the capability source obvious:

- `GLM-5.2 + GLM-5V-Turbo = GLM-5.2V`
- `Coding model + Web Search = coding model with live retrieval`
- `General model + image/video generation tools = Agent model that can produce media assets`
- `General model + custom MCP tool = Agent model that can access internal systems`
