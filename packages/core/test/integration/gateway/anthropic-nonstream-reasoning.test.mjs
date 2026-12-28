import { startRestai, stopRestai } from "./restai-fixture.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";

const model = "z-ai/glm-5.3";

test("#1793 coalesces OpenAI reasoning for non-streaming Anthropic clients", { timeout: 30000 }, async () => {
  const upstreamBodies = [];
  const upstream = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    upstreamBodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));

    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      id: "chatcmpl-reasoning",
      object: "chat.completion",
      model,
      choices: [{
        index: 0,
        message: {
          role: "assistant",
          reasoning_content: "Choose carefully.",
          reasoning_details: [
            { type: "reasoning.text", text: "Choose ", format: "openrouter", index: 0 },
            { type: "reasoning.text", text: "carefully.", format: "openrouter", index: 0 }
          ],
          content: "California."
        },
        finish_reason: "stop"
      }],
      usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 }
    }));
  });

  try {
    await listen(upstream);
    const upstreamOrigin = `http://127.0.0.1:${upstream.address().port}`;

    const appConfig = createDefaultAppConfig();
    appConfig.Providers = [{
      apiKey: "test-only",
      baseUrl: "https://openrouter.ai/api/v1",
      id: "openrouter",
      models: [model],
      name: "OpenRouter",
      type: "openai_chat_completions"
    }];

    const origin = await startRestai(appConfig.Providers.map(p => ({
      ...p, baseUrl: upstreamOrigin + "/api/v1"
    })), appConfig);
    for (const provider of ["OpenRouter"]) {
      const response = await fetch(`${origin}/v1/messages`, {
        method: "POST",
        headers: { authorization: "Bearer test-miwu", "content-type": "application/json" },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({
          model: `${provider}/${model}`,
          max_tokens: 300,
          thinking: { type: "enabled", budget_tokens: 200 },
          messages: [{ role: "user", content: "In one sentence, name a US state." }]
        })
      });
      const responseText = await response.text();

      assert.equal(response.status, 200, responseText);
      const payload = JSON.parse(responseText);
      assert.deepEqual(payload.content, [
        { type: "thinking", thinking: "Choose carefully." },
        { type: "text", text: "California." }
      ]);
      assert.equal(payload.stop_reason, "end_turn");
    }
    assert.equal(upstreamBodies.length, 1);
    assert.notEqual(upstreamBodies[0].stream, true);
  } finally {
    await stopRestai();
    upstream.closeAllConnections();
    await new Promise((resolve) => upstream.close(resolve));
  }
});

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
}
