import { startRestai, stopRestai } from "./restai-fixture.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";

function fakePngBase64() {
  const ihdr = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(ihdr, 0);
  ihdr.writeUInt32BE(13, 8);
  ihdr.write("IHDR", 12, "ascii");
  ihdr.writeUInt32BE(640, 16);
  ihdr.writeUInt32BE(480, 20);
  return Buffer.concat([ihdr, Buffer.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ".repeat(64))]).toString("base64");
}

test("wire: tool_result images convert to multimodal inlineData / image_url instead of stringified Base64 JSON", { timeout: 30000 }, async () => {
  const pngData = fakePngBase64();
  const captured = [];

  const upstream = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    captured.push({ url: request.url, body });

    if (request.url?.includes(":generateContent")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        candidates: [{
          content: { role: "model", parts: [{ text: "Gemini saw the image." }] },
          finishReason: "STOP"
        }],
        usageMetadata: { promptTokenCount: 280, candidatesTokenCount: 6, totalTokenCount: 286 }
      }));
      return;
    }

    if (request.url?.endsWith("/chat/completions")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        id: "chatcmpl-vision",
        object: "chat.completion",
        model: "qwen3.8-max",
        choices: [{
          index: 0,
          message: { role: "assistant", content: "Qwen saw the image." },
          finish_reason: "stop"
        }],
        usage: { prompt_tokens: 310, completion_tokens: 6, total_tokens: 316 }
      }));
      return;
    }

    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      id: "msg-anthropic",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-5-5",
      content: [{ type: "text", text: "Claude saw the native tool_result image." }],
      stop_reason: "end_turn",
      usage: { input_tokens: 300, output_tokens: 8 }
    }));
  });


  try {
    await listen(upstream);
    const upstreamOrigin = `http://127.0.0.1:${upstream.address().port}`;

    const appConfig = createDefaultAppConfig();
    appConfig.Providers = [
      {
        apiKey: "test-gemini",
        baseUrl: "https://generativelanguage.googleapis.com",
        id: "google-gemini",
        models: ["gemini-4-argon"],
        name: "Google Gemini",
        type: "gemini_generate_content"
      },
      {
        apiKey: "test-qwen",
        baseUrl: "https://openrouter.ai/api/v1",
        id: "qwen",
        models: ["qwen3.8-max"],
        name: "QwenTokenPlan",
        type: "openai_chat_completions"
      },
      {
        apiKey: "test-claude",
        baseUrl: "https://api.anthropic.com",
        id: "anthropic-native",
        models: ["claude-sonnet-5-5"],
        name: "AnthropicNative",
        type: "anthropic_messages"
      }
    ];

    const origin = await startRestai(appConfig.Providers.map(p => ({
      ...p, baseUrl: upstreamOrigin + new URL(p.baseUrl).pathname
    })), appConfig);
    const buildReadImageTurn = (model) => ({
      model,
      max_tokens: 128,
      tools: [
        {
          name: "Read",
          description: "Read a file or image",
          input_schema: { type: "object", properties: { file_path: { type: "string" } }, required: ["file_path"] }
        }
      ],
      messages: [
        { role: "user", content: "Inspect prototype.png" },
        {
          role: "assistant",
          content: [
            { type: "tool_use", id: "call_read_img", name: "Read", input: { file_path: "/tmp/prototype.png" } }
          ]
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "call_read_img",
              content: [
                {
                  type: "image",
                  source: { type: "base64", media_type: "image/png", data: pngData }
                }
              ]
            }
          ]
        }
      ]
    });

    // 1. Google Gemini: must receive functionResponse (without Base64) + inlineData
    const geminiResp = await fetch(`${origin}/v1/messages`, {
      method: "POST",
      headers: { authorization: "Bearer test-miwu", "content-type": "application/json" },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify(buildReadImageTurn("Google Gemini/gemini-4-argon"))
    });
    assert.equal(geminiResp.status, 200, await geminiResp.clone().text());

    const geminiUpstream = captured[0].body;
    // Gemini separates function responses and inline media into consecutive
    // user entries. Both belong to the same turn after the model's tool call.
    const contents = geminiUpstream.contents;
    const lastModel = contents.findLastIndex(entry => entry.role === "model");
    assert.ok(lastModel >= 0);
    const geminiLastTurnParts = contents.slice(lastModel + 1).flatMap(entry => entry.parts);
    const geminiFnResp = geminiLastTurnParts.find((part) => part.functionResponse);
    const geminiInlineData = geminiLastTurnParts.find((part) => part.inlineData);
    assert.ok(geminiFnResp, "Gemini turn must contain functionResponse");
    assert.ok(geminiInlineData, "Gemini turn must contain inlineData");
    assert.equal(JSON.stringify(geminiFnResp).includes(pngData.slice(0, 48)), false, "functionResponse must not contain raw Base64");
    assert.equal(geminiInlineData.inlineData.mimeType, "image/png");
    assert.equal(geminiInlineData.inlineData.data, pngData);

    // 2. OpenAI Chat Completions (Qwen): must receive role=tool (without Base64) + role=user with image_url
    const qwenResp = await fetch(`${origin}/v1/messages`, {
      method: "POST",
      headers: { authorization: "Bearer test-miwu", "content-type": "application/json" },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify(buildReadImageTurn("QwenTokenPlan/qwen3.8-max"))
    });
    assert.equal(qwenResp.status, 200, await qwenResp.clone().text());

    const qwenUpstream = captured[1].body;
    const toolMessage = qwenUpstream.messages.find((msg) => msg.role === "tool");
    const trailingUserMessage = qwenUpstream.messages.at(-1);
    assert.ok(toolMessage, "OpenAI chat payload must include role=tool");
    assert.equal(String(toolMessage.content).includes(pngData.slice(0, 48)), false, "role=tool must not contain raw Base64");
    assert.equal(trailingUserMessage.role, "user");
    assert.ok(Array.isArray(trailingUserMessage.content));
    assert.equal(trailingUserMessage.content[0].type, "image_url");
    assert.equal(trailingUserMessage.content[0].image_url.url, `data:image/png;base64,${pngData}`);

    // 3. Native Anthropic passthrough: must preserve original nested tool_result image untouched
    const claudeResp = await fetch(`${origin}/v1/messages`, {
      method: "POST",
      headers: { authorization: "Bearer test-miwu", "content-type": "application/json" },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify(buildReadImageTurn("AnthropicNative/claude-sonnet-5-5"))
    });
    assert.equal(claudeResp.status, 200, await claudeResp.clone().text());

    const claudeUpstream = captured[2].body;
    const claudeToolResult = claudeUpstream.messages.at(-1).content;
    assert.equal(claudeToolResult.length, 1);
    assert.equal(claudeToolResult[0].type, "tool_result");
    assert.equal(claudeToolResult[0].content[0].type, "image");
    assert.equal(claudeToolResult[0].content[0].source.data, pngData);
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
