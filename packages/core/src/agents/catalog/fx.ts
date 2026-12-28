export function fxSettings(base: string, model: string, ids: string[]) {
  return {
    provider: "miwu", models: { miwu: model }, providers: { miwu: {
      protocol: "openai-chat-completions", base_url: base + "/v1", auth: { type: "none" }, tool_choice_mode: "send",
      model_metadata: Object.fromEntries(ids.slice(0, 256).map(id => [id, { supports_tool_use: true, supports_vision: false }]))
    } }
  };
}
