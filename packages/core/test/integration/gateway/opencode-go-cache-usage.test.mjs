import { openCodeSessionHeader } from "@miwu/core/gateway/core-runtime/upstream-header-sanitizer.ts";
import { startRestai, stopRestai } from "./restai-fixture.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";

const model = "deepseek-v4.1-flash";
const cacheReadTokens = 800;
const promptTokens = 1000;

test("#1791 actual gateway reports OpenCode Go cache reads to Anthropic clients", { timeout: 30000 }, async () => {
  const captured = [];
  const upstream = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    captured.push({ body, headers: request.headers, path: request.url });

    if (request.url.endsWith("/messages")) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        id: "msg-cache-native",
        type: "message",
        role: "assistant",
        model,
        content: [{ type: "text", text: "cached" }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: {
          input_tokens: promptTokens - cacheReadTokens,
          output_tokens: 1,
          cache_read_input_tokens: cacheReadTokens,
          cache_creation_input_tokens: 0
        }
      }));
      return;
    }

    if (body.stream) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(`data: ${JSON.stringify({
        id: "chatcmpl-cache-stream",
        object: "chat.completion.chunk",
        created: 1,
        model,
        choices: [{ index: 0, delta: { role: "assistant", content: "cached" }, finish_reason: null }]
      })}\n\n`);
      response.write(`data: ${JSON.stringify({
        id: "chatcmpl-cache-stream",
        object: "chat.completion.chunk",
        created: 1,
        model,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: 1,
          total_tokens: promptTokens + 1,
          prompt_cache_hit_tokens: cacheReadTokens,
          prompt_cache_miss_tokens: promptTokens - cacheReadTokens,
          prompt_tokens_details: {}
        }
      })}\n\n`);
      response.end("data: [DONE]\n\n");
      return;
    }

    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({
      id: "chatcmpl-cache-json",
      object: "chat.completion",
      created: 1,
      model,
      choices: [{ index: 0, message: { role: "assistant", content: "cached" }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: 1,
        total_tokens: promptTokens + 1,
        prompt_cache_hit_tokens: cacheReadTokens,
        prompt_cache_miss_tokens: promptTokens - cacheReadTokens,
        prompt_tokens_details: {}
      }
    }));
  });

  try {
    await listen(upstream);
    const upstreamOrigin = `http://127.0.0.1:${upstream.address().port}`;

    const sessionId = "claude-conversation-1791";
    const requestBody = {
      model: "opencode-go-chat/" + model,
      max_tokens: 16,
      system: [{ type: "text", text: "stable prefix", cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "hello" }]
    };
    const headers = {
      authorization: "Bearer test-miwu",
      "content-type": "application/json",
      "user-agent": "claude-cli/2.1.220",
      "x-claude-code-session-id": sessionId,
      "x-target-provider": "opencode-go-chat"
    };

    // Loopback is not an OpenCode host. Supply the derived session as a provider
    // header so protocol conversion still strips client session identifiers.
    const extraHeaders = {
      "x-opencode-session": openCodeSessionHeader("https://opencode.ai/zen/go/v1/chat/completions", headers, requestBody)
    };
    assert.equal(extraHeaders["x-opencode-session"], sessionId);
    const origin = await startRestai([
      { name: "opencode-go-chat", type: "openai_chat_completions", baseUrl: upstreamOrigin + "/zen/go/v1", apiKey: "test-only", models: [model], extraHeaders },
      { name: "opencode-go-anthropic", type: "anthropic_messages", baseUrl: upstreamOrigin + "/zen/go", apiKey: "test-only", models: [model], extraHeaders }
    ]);
    const jsonResponse = await fetch(`${origin}/v1/messages`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify(requestBody)
    });
    const jsonResponseText = await jsonResponse.text();
    assert.equal(jsonResponse.status, 200, jsonResponseText);
    const jsonPayload = JSON.parse(jsonResponseText);
    assert.equal(jsonPayload.usage.input_tokens, promptTokens - cacheReadTokens);
    assert.equal(jsonPayload.usage.cache_read_input_tokens, cacheReadTokens);

    const streamResponse = await fetch(`${origin}/v1/messages`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ ...requestBody, stream: true })
    });
    const streamResponseText = await streamResponse.text();
    assert.equal(streamResponse.status, 200, streamResponseText);
    const events = parseSseEvents(streamResponseText);
    const finalUsage = events.findLast((event) => event.usage?.cache_read_input_tokens !== undefined)?.usage;
    assert.equal(finalUsage?.input_tokens, promptTokens - cacheReadTokens);
    assert.equal(finalUsage?.cache_read_input_tokens, cacheReadTokens);

    const nativeResponse = await fetch(`${origin}/v1/messages`, {
      method: "POST",
      headers: { ...headers, "x-target-provider": "opencode-go-anthropic" },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ ...requestBody, model: "opencode-go-anthropic/" + model })
    });
    const nativeResponseText = await nativeResponse.text();
    assert.equal(nativeResponse.status, 200, nativeResponseText);
    const nativePayload = JSON.parse(nativeResponseText);
    assert.equal(nativePayload.usage.input_tokens, promptTokens - cacheReadTokens);
    assert.equal(nativePayload.usage.cache_read_input_tokens, cacheReadTokens);

    assert.equal(captured.length, 3);
    for (const request of captured) {
      assert.equal(request.headers["x-opencode-session"], sessionId);
      assert.equal(request.headers["user-agent"], "claude-cli/2.1.220");
    }
    assert.equal(captured[0].path, "/zen/go/v1/chat/completions");
    assert.equal(captured[1].path, "/zen/go/v1/chat/completions");
    assert.equal(captured[1].body.stream_options?.include_usage, true);
    assert.equal(captured[2].path, "/zen/go/v1/messages");
    assert.deepEqual(captured[2].body.system[0].cache_control, { type: "ephemeral" });
  } finally {
    await stopRestai();
    upstream.closeAllConnections();
    await new Promise((resolve) => upstream.close(resolve));
  }
});

function parseSseEvents(payload) {
  return payload
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data: ") && line !== "data: [DONE]")
    .map((line) => JSON.parse(line.slice("data: ".length)));
}

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
}
