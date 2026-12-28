// Captured from MIWU 6b6ca0cb with gateway 0a2c0abd and both release patches.
// A = Messages, C = Chat, R = Responses, G = Gemini. D is Chat without deferred tools.
// Keep every parameter variation from both passes, including repeated controls.
export function comparisonCases(extended) {
  const data = [];
  function probe(id, url, body, method = "POST") {
    data.push({ id, url, body, method });
  }
  const messages = [{ role: "user", content: "Hello" }],
    tool = { name: "echo", description: "Echo", input_schema: { type: "object", properties: {} } };
  const paths = {
    A: "/v1/messages",
    C: "/v1/chat/completions",
    R: "/v1/responses",
    G: "/v1beta/models/MODEL:generateContent",
  };
  const defaults = {
    A: { max_tokens: 256, messages },
    C: { messages },
    R: { input: "Hello" },
    G: { contents: [{ role: "user", parts: [{ text: "Hello" }] }] },
  };
  const params = {
    A: {
      baseline: {},
      no_max: { max_tokens: undefined },
      top_k: { top_k: 12 },
      stop: { stop_sequences: ["x"] },
      metadata: { metadata: { user_id: "u-test" } },
      system_cached: { system: [{ type: "text", text: "be brief", cache_control: { type: "ephemeral" } }] },
      cache: { cache_control: { type: "ephemeral" } },
      context_management: { context_management: { edits: [{ type: "clear_tool_uses_20250919" }] } },
      output_config: { output_config: { effort: "high" } },
      thinking: { thinking: { type: "enabled", budget_tokens: 128 } },
      adaptive: { thinking: { type: "adaptive" }, output_config: { effort: "high" } },
      service_tier: { service_tier: "auto" },
      tools: { tools: [tool] },
      tool_choice: { tools: [tool], tool_choice: { type: "auto", disable_parallel_tool_use: true } },
      defer_loading: { tools: [{ ...tool, defer_loading: true }] },
      tool_search: { tools: [{ type: "tool_search_tool_regex_20251119", name: "tool_search_tool_regex" }] },
      mcp_servers: { mcp_servers: [] },
      web_search: { tools: [{ type: "web_search_20250305", name: "web_search" }] },
      output_format: { output_format: { type: "json_schema", schema: { type: "object", properties: {} } } },
      speed: { speed: "fast" },
      safeguards: { safeguards: { enabled: true } },
      container: { container: "cntr_abc" },
      future: { future_test: 12 },
    },
    C: {
      baseline: {},
      max_tokens: { max_tokens: 139 },
      max_completion_tokens: { max_completion_tokens: 139 },
      temperature: { temperature: 0.3, top_p: 0.5 },
      seed: { seed: 42 },
      frequency_penalty: { frequency_penalty: 0.2 },
      presence_penalty: { presence_penalty: 0.1 },
      logprobs: { logprobs: true },
      n: { n: 2 },
      user: { user: "probe" },
      response_format: { response_format: { type: "json_object" } },
      reasoning_effort: { reasoning_effort: "high" },
      tools: { tools: [{ type: "function", function: { name: "echo", parameters: tool.input_schema } }] },
      service_tier: { service_tier: "auto" },
      store: { store: false },
      stop: { stop: ["a"] },
      future: { future_test: 12 },
    },
    R: {
      baseline: {},
      max_tokens: { max_tokens: 135 },
      previous_response_id: { previous_response_id: "resp_abc" },
      store_true: { store: true },
      store_false: { store: false },
      background: { background: true },
      input_item: { input: [{ type: "item_reference", id: "msg_a" }] },
      prompt_cache_key: { prompt_cache_key: "probe" },
      truncation: { truncation: "auto" },
      include: { include: ["reasoning.encrypted_content"] },
      conversation: { conversation: "conv_abc" },
      service_tier: { service_tier: "auto" },
      reasoning: { reasoning: { effort: "high", summary: "auto" } },
      verbosity: { text: { verbosity: "low" } },
      web_search: { tools: [{ type: "web_search" }] },
      future: { future_test: 12 },
    },
    G: {
      baseline: {},
      topK: { generationConfig: { topK: 20 } },
      temperature: { generationConfig: { temperature: 0.1, maxOutputTokens: 150 } },
      safetySettings: { safetySettings: [{ category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_ONLY_HIGH" }] },
      cachedContent: { cachedContent: "cachedContents/123" },
      candidateCount: { generationConfig: { candidateCount: 2 } },
      responseModalities: { generationConfig: { responseModalities: ["TEXT"] } },
      thinkingConfig: { generationConfig: { thinkingConfig: { thinkingBudget: 50 } } },
      googleSearch: { tools: [{ googleSearch: {} }] },
    },
  };

  if (!extended) {
    for (const [source, targets] of Object.entries({ A: "ACR", C: "CAR", R: "RCA", G: "GC" })) {
      for (const target of targets) {
        const model = "demo" + target;
        const url = paths[source].replace("MODEL", model);
        for (const [name, extra] of Object.entries(params[source]))
          probe(source + target + "-" + name, url, {
            ...(source === "G" ? {} : { model: target + "/" + model }),
            ...defaults[source],
            ...extra,
          });
      }
    }
    for (const [suffix, method, body] of [
      ["/v1/responses/resp_abc", "GET"],
      ["/v1/responses/resp_abc/input_items", "GET"],
      ["/v1/responses/resp_abc/cancel", "POST"],
      ["/v1/responses/compact", "POST", { model: "R/demoR", input: [{ role: "user", content: "test" }] }],
      ["/v1/responses/input_tokens", "POST", { model: "R/demoR", input: "Hello" }],
      ["/v1/embeddings", "POST", { model: "C/demoC", input: "Hi" }],
      ["/v1/messages/count_tokens", "POST", { model: "A/demoA", messages }],
      ["/ready", "GET"],
      ["/v1/models", "GET"],
    ])
      probe(method + suffix, suffix, body, method);
  } else {
    for (const [src, target] of ["AC", "AR", "AD", "AA", "RC", "RA", "RR", "CA", "CG", "GC", "GR", "GA", "AG", "RG"]) {
      const model = "demo" + target;
      const more = {
        A: {
          cc_bundle: {
            stream: false,
            thinking: { type: "adaptive" },
            output_config: { effort: "high" },
            tools: [tool],
            cache_control: { type: "ephemeral" },
            metadata: { user_id: "internal-test" },
            context_management: { edits: [{ type: "clear_thinking_20251015", keep: "all" }] },
          },
          ctx: { context_management: { edits: [{ type: "clear_thinking_20251015", keep: "all" }] } },
          cached: {
            messages: [
              {
                role: "user",
                content: [{ type: "text", text: "Hey", cache_control: { type: "ephemeral", ttl: "1h" } }],
              },
            ],
          },
          toolsEx: { tools: [{ ...tool, input_examples: [{}] }] },
          defer: { tools: [{ ...tool, defer_loading: true }] },
          search: {
            tools: [
              { type: "tool_search_tool_regex_20251119", name: "tool_search_tool_regex" },
              { ...tool, defer_loading: true },
            ],
          },
          effort_max: { output_config: { effort: "max" } },
          effort_xhigh: { output_config: { effort: "xhigh" } },
          adaptive: { thinking: { type: "adaptive", display: "omitted" } },
          structured: {
            output_config: {
              format: {
                type: "json_schema",
                schema: { type: "object", properties: { x: { type: "string" } }, additionalProperties: false },
              },
            },
          },
          tool_turn: {
            messages: [
              ...messages,
              { role: "assistant", content: [{ type: "tool_use", id: "tool_1", input: {}, name: "echo" }] },
              { role: "user", content: [{ type: "tool_result", tool_use_id: "tool_1", content: "yes" }] },
            ],
            tools: [tool],
          },
          reason_turn: {
            messages: [
              ...messages,
              {
                role: "assistant",
                content: [
                  { type: "thinking", thinking: "work", signature: "sig-ex" },
                  { type: "text", text: "OK" },
                ],
              },
              ...messages,
            ],
          },
          image: {
            messages: [
              {
                role: "user",
                content: [
                  {
                    type: "image",
                    source: {
                      type: "base64",
                      media_type: "image/png",
                      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
                    },
                  },
                  { type: "text", text: "Hi" },
                ],
              },
            ],
          },
          websearch: { tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }] },
          speed: { speed: "fast" },
          webfetch: { tools: [{ type: "web_fetch_20250910", name: "web_fetch" }] },
        },
        R: {
          customTool: { tools: [{ type: "custom", name: "apply_patch", description: "apply" }] },
          encrypted: {
            input: [
              { type: "reasoning", summary: [], encrypted_content: "opaque-token" },
              { role: "user", content: "hello" },
            ],
          },
          include_empty: { include: [] },
          verbosity: { text: { verbosity: "medium" } },
          codex: {
            store: false,
            parallel_tool_calls: true,
            reasoning: { effort: "high", summary: "auto" },
            include: ["reasoning.encrypted_content"],
            prompt_cache_key: "sess_1",
            tools: [],
          },
          service_tier: { service_tier: "priority" },
          websearch: { tools: [{ type: "web_search" }] },
          instruction: { instructions: "Hi" },
          user: { user: "testuser" },
        },
        C: { max: { max_tokens: 32 } },
        G: { temp: { generationConfig: { maxOutputTokens: 45 } } },
      };
      const cases = { baseline: {}, bare: { model }, ...more[src] };
      if (target === "C" && src !== "G")
        Object.assign(cases, {
          stream: { stream: true },
          streamExt:
            src === "R" ? { stream: true, include: ["reasoning.encrypted_content"] } : { stream: true, top_k: 1 },
        });
      for (const [k, extra] of Object.entries(cases))
        probe(src + target + "-" + k, paths[src].replace("MODEL", model), {
          ...(src === "G" ? {} : { model: target + "/" + model }),
          ...defaults[src],
          ...extra,
        });
    }
    for (const val of [false, true])
      probe("Fusion-" + val, paths.A, {
        model: "Fusion/guarded",
        ...defaults.A,
        ...(val ? { safeguards: { synthetic_check: { tool_use_id: "toolu_guard_test_123" } } } : {}),
      });
    for (const [i, url] of [
      "/health",
      "/ready",
      "/v1/models",
      "/v1/messages?beta=true",
      "/v1/chat/completions?api-version=2024-10-21",
      "/v1/responses?trace=example",
      "/v1/responses/resp_abc/input_items",
      "/v1/models/demoA",
      "/metrics",
    ].entries()) {
      const k = [3, 4, 5].indexOf(i),
        src = ["A", "C", "R"][k];
      probe(url, url, k >= 0 ? { model: src + "/demo" + src, ...defaults[src] } : null, k >= 0 ? "POST" : "GET");
    }
  }
  return data;
}
