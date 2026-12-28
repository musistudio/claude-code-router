import { applyMetaTokenFloor } from "@miwu/core/gateway/core-runtime/meta-token-floor.ts";
import { startRestai, stopRestai } from "./restai-fixture.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";

const model = "meta/muse-spark-1.3-contributor";

test("#1781 actual gateway preserves parallel Anthropic tool IDs in Chat and Responses", { timeout: 30000 }, async () => {
  const captured = [];
  const upstream = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    captured.push({ path: request.url, body });
    response.setHeader("content-type", "application/json");
    if (request.url.endsWith("/chat/completions")) {
      response.end(JSON.stringify({ id: "chat-test", object: "chat.completion", model, choices: [
        { index: 0, message: { role: "assistant", content: "done" }, finish_reason: "stop" }
      ], usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 } }));
    } else {
      response.end(JSON.stringify({ id: "resp-test", object: "response", model, status: "completed", output: [
        { type: "message", id: "msg-test", role: "assistant", content: [{ type: "output_text", text: "done", annotations: [] }] }
      ], usage: { input_tokens: 10, output_tokens: 1, total_tokens: 11 } }));
    }
  });
  try {
    await listen(upstream);
    const upstreamOrigin = `http://127.0.0.1:${upstream.address().port}`;
    const origin = await startRestai(["openai_chat_completions", "openai_responses"].map(type => ({
      name: type, type, baseUrl: upstreamOrigin + "/api/v1", apiKey: "test-only", models: [model]
    })));
    // The mock transport uses loopback. Exercise the official-domain policy
    // explicitly, then verify the resulting limit on both wire protocols.
    const maxTokens = applyMetaTokenFloor({
      url: "https://openrouter.ai/api/v1/chat/completions", body: { model, max_tokens: 1 }
    }).body.max_tokens;
    const ids = Array.from({ length: 12 }, (_, index) => `toolu_${index}`);
    for (const protocol of ["openai_chat_completions", "openai_responses"]) {
      const response = await fetch(`${origin}/v1/messages`, {
        method: "POST", headers: { authorization: "Bearer test-miwu", "content-type": "application/json", "x-target-provider": protocol },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({ model: protocol + "/" + model, max_tokens: maxTokens, messages: [
          { role: "user", content: "inspect files" },
          { role: "assistant", content: ids.map((id) => ({ type: "tool_use", id, name: "read_file", input: { path: id } })) },
          { role: "user", content: ids.map((id) => ({ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: `result ${id}` }] })) }
        ], tools: [{ name: "read_file", input_schema: { type: "object", properties: { path: { type: "string" } } } }] })
      });
      assert.equal(response.status, 200, await response.text());
      const { body } = captured.at(-1);
      if (protocol === "openai_responses") {
        assert.deepEqual(body.input.filter((item) => item.type === "function_call").map((item) => item.call_id), ids);
        assert.deepEqual(body.input.filter((item) => item.type === "function_call_output").map((item) => item.call_id), ids);
        assert.equal(body.max_output_tokens, 16);
      } else {
        assert.deepEqual(body.messages.flatMap((item) => item.tool_calls ?? []).map((item) => item.id), ids);
        assert.deepEqual(body.messages.filter((item) => item.role === "tool").map((item) => item.tool_call_id), ids);
        assert.equal(body.max_tokens ?? body.max_completion_tokens, 16);
      }
    }
    assert.equal(captured.length, 2);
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
