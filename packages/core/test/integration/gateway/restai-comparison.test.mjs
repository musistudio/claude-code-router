import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import { once } from "node:events";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { startRestai, stopRestai } from "./restai-fixture.mjs";
import { standalone, echoMcp } from "./restai-standalone-fixture.mjs";
import { comparisonCases } from "./restai-comparison-cases.mjs";

const types = {
  A: "anthropic_messages",
  C: "openai_chat_completions",
  R: "openai_responses",
  G: "gemini_generate_content",
};

for (const native of [false, true]) for (const extended of [false, true])
  test(
    (native ? "Standalone Rust" : "Managed RestAI") + " vs 3.x – " + (extended ? "tools, history and endpoints" : "195 protocol and parameter cases"),
    { timeout: 90000 },
    async (t) => {
      const received = [], rpc = [];
      let invalidJsonReply = false;
      const mock = http.createServer(async (req, res) => {
        let data = [];
        for await (const b of req) data.push(b);
        let body = {};
        try {
          body = JSON.parse(Buffer.concat(data));
        } catch {}
        if (req.url === '/mcp') return echoMcp(req, res, body, rpc);
        received.push({
          url: req.url,
          body,
          header: Object.fromEntries(
            Object.entries(req.headers).filter(([name]) =>
              [
                "anthropic-beta",
                "anthropic-version",
                "x-custom-probe",
                "x-custom-api-key",
                "x-miwu-field-authorization",
                "x-miwu-web-search-limit",
                "x-forwarded-for",
                "cookie",
                "openai-beta",
                "x-client-request-id",
                "user-agent",
              ].includes(name),
            ),
          ),
        });
        const model = body.model ?? "unknown";
        const chat = {
          id: "chatcmpl_abc",
          object: "chat.completion",
          created: 1711231345,
          model,
          choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
        };
        const msg = {
          id: "msg_example",
          type: "message",
          role: "assistant",
          model,
          content: [
            {
              type: "text",
              text:
                !invalidJsonReply && body.system?.some?.((s) => s.text?.includes("single valid JSON object"))
                  ? JSON.stringify({ result: "OK" })
                  : "OK",
            },
          ],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 5, output_tokens: 2 },
        };
        const responses = {
          id: "resp_abc",
          object: "response",
          created_at: 1711231345,
          status: "completed",
          model,
          output: [
            {
              id: "msg_a",
              type: "message",
              status: "completed",
              role: "assistant",
              content: [{ type: "output_text", text: "OK", annotations: [] }],
            },
          ],
          usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
        };
        const gem = {
          candidates: [{ index: 0, content: { role: "model", parts: [{ text: "OK" }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 7 },
        };
        if (req.url.endsWith("/embeddings")) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({ object: "list", model, data: [{ index: 0, object: "embedding", embedding: [0.2] }] }),
          );
          return;
        }
        if (body.tools?.some((tool) => tool.type === "web_search")) {
          responses.output.unshift({
            type: "web_search_call",
            id: "ws_one",
            status: "completed",
            action: { type: "search", query: "example" },
          });
        }
        if (body.tools?.some((tool) => tool.type?.startsWith("web_search_"))) {
          msg.content.unshift(
            { type: "server_tool_use", id: "srvtoolu_a", name: "web_search", input: { query: "example" } },
            { type: "web_search_tool_result", tool_use_id: "srvtoolu_a", content: [] },
          );
          msg.content.at(-1).citations = [{ type: "web_search_result_location", url: "https://example.org/" }];
        }
        if (body.stream && req.url.includes("/chat/completions")) {
          res.writeHead(200, { "content-type": "text/event-stream" });
          for (const [delta, finish_reason] of [
            [{ role: "assistant", content: "OK" }, null],
            [{}, "stop"],
          ])
            res.write(
              "data: " +
                JSON.stringify({
                  ...chat,
                  object: "chat.completion.chunk",
                  choices: [{ index: 0, delta, finish_reason }],
                }) +
                "\n\n",
            );
          res.end("data: [DONE]\n\n");
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify(
            req.url.includes("/messages")
              ? msg
              : req.url.includes("/responses")
                ? responses
                : req.url.includes(":generateContent")
                  ? gem
                  : chat,
          ),
        );
      });

      mock.listen(0, "127.0.0.1");
      await once(mock, "listening");
      t.after(async () => {
        await stopRestai();
        mock.closeAllConnections();
        mock.close();
      });
      const base = "http://127.0.0.1:" + mock.address().port;
      const config = createDefaultAppConfig();
      config.Providers = Object.entries(types).map(([name, type]) => ({
        name,
        type,
        baseUrl: base + "/" + name + (name === "A" ? "" : name === "G" ? "/v1beta" : "/v1"),
        api_key: "test-upstream",
        models: ["demo" + name],
      }));
      if (extended) {
        const code = `
    require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
      const { id, method, params } = JSON.parse(line);
      if (id == null) return;
      const result = method === "tools/list" ? { tools: [{ name: "echo", inputSchema: { type: "object" } }] }
        : method === "tools/call" ? { content: [{ type: "text", text: "echo " + params.arguments.value }] }
        : { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "echo", version: "1" } };
      console.log(JSON.stringify({ id, jsonrpc: "2.0", result }));
    });`;
        config.toolHub.enabled = false;
        config.agent.mcpServers = [
          {
            name: "echo",
            stdioMessageMode: "newline-json",
            transport: "stdio",
            command: process.execPath,
            args: ["-e", code],
          },
        ];
        config.virtualModelProfiles = [
          {
            id: "guarded",
            key: "guarded",
            displayName: "Guarded",
            enabled: true,
            match: { exactAliases: ["guarded", "Fusion/guarded"], prefixes: [], suffixes: [] },
            baseModel: { mode: "fixed", fixedModel: "A/demoA" },
            tools: [{ name: "echo", description: "echo", visibility: "internal" }],
            execution: {
              mode: "tool_loop",
              maxTurns: 2,
              maxToolCalls: 2,
              clientToolsPolicy: "passthrough",
              streamMode: "buffered",
            },
            materialization: { enabled: true, includeInGatewayModels: true },
          },
        ];
        config.Providers.push({
          name: "D",
          type: types.C,
          api_key: "test-upstream",
          models: ["demoD"],
          baseUrl: base + "/D/v1",
          supportsDeferredTools: false,
        });
      }
      const endpoint = native ? (await standalone(t, config.Providers, extended ? {
        virtualModelProfiles: config.virtualModelProfiles,
        gateway: { port: 0, mcpServers: [{ name: "echo", transport: "streamable-http", url: base + "/mcp" }] }
      } : {})).endpoint : await startRestai(config.Providers, config);
      const cases = comparisonCases(extended);
      assert.equal(cases.length, extended ? 164 : 195);
      const errors = [];
      const baselines = new Map();
      for (const { id, method, url, body } of cases) {
        const rpcBefore = rpc.length;
        const before = received.length;
        const result = await fetch(endpoint + url, {
          method,
          body: body ? JSON.stringify(body) : undefined,
          headers: {
            "content-type": "application/json",
            authorization: "Bearer test-miwu",
            "x-custom-probe": "present",
            "x-custom-api-key": "private",
            "x-miwu-field-authorization": "untrusted",
            "x-forwarded-for": "192.0.2.1",
            cookie: "private=true",
            "anthropic-beta": "test-2025",
            "anthropic-version": "2023-06-01",
          },
          signal: AbortSignal.timeout(10000),
        });
        const text = await result.text();
        const calls = received.slice(before);
        try {
          // Fusion checks internal tool execution before any protocol conversion.
          const missing = ["/v1/models/demoA", "/metrics"].includes(url);
          const expected = id === "Fusion-true" ? 400 : missing ? 404 : 200;
          assert.equal(result.status, expected, text.slice(0, 160));
          if (id === "Fusion-false") {
            assert.equal(calls.length, 1);
            assert.equal(calls[0].body.model, "demoA");
            assert.equal(calls[0].body.tools[0].name, "echo");
            if (native) assert.ok(rpc.some(entry => entry.method === "tools/list"));
          }
          if (id === "Fusion-true") assert.equal(rpc.length, rpcBefore);
          if (expected !== 200) {
            assert.equal(calls.length, 0);
            if (id === "Fusion-true") assert.match(text, /safeguards.*client-owned tool execution/i);
            continue;
          }
          if (url === "/ready") {
            assert.equal(JSON.parse(text).ready, true);
            assert.equal(JSON.parse(text).status, "ready");
            continue;
          }
          if (url === "/v1/embeddings") {
            assert.equal(calls[0].url, "/C/v1/embeddings");
            assert.equal(calls[0].body.model, "demoC");
            assert.deepEqual(JSON.parse(text).data[0].embedding, [0.2]);
          }
          if (url.endsWith("/input_items")) assert.equal(calls[0].url, "/R" + url);
          if (!/^[ACRG][ACRGD]-/.test(id)) continue;
          const target = id[1];
          assert.equal(calls.length, 1);
          const call = calls[0];
          assert.ok(call.url.startsWith("/" + target + "/"), call.url);
          if (target !== "G") assert.equal(call.body.model, "demo" + target);
          if (id.endsWith("-baseline")) {
            baselines.set(id.slice(0, 2), call.body);
            assert.equal(call.header["x-custom-probe"], "present");
            for (const key of ["x-custom-api-key", "x-miwu-field-authorization", "x-forwarded-for", "cookie"]) {
              assert.equal(call.header[key], undefined);
            }
          }
          if (id.endsWith("-stream") || id.endsWith("-streamExt")) {
            assert.match(text, id[0] === "A" ? /message_stop/ : /response.completed/);
            assert.match(text, /OK/);
            if (id[0] === "R") assert.match(text, /"output_text":"OK"/);
            continue;
          }
          const value = JSON.parse(text);
          if (id === "CA-response_format")
            assert.deepEqual(JSON.parse(value.choices[0].message.content), { result: "OK" });
          assert.match(text, /OK/);
          if (id === "AR-web_search" || id === "AR-websearch") assert.equal(call.body.tools[0].type, "web_search");
          if (id === "AR-websearch") {
            assert.equal(call.body.max_tool_calls, 3);
            assert.equal(call.body.tools[0].max_uses, undefined);
            assert.equal(call.header["x-miwu-web-search-limit"], undefined);
          }
          if (id === "AR-web_search") assert.equal(call.body.max_tool_calls, undefined);
          if (id === "RA-web_search" || id === "RA-websearch") assert.match(call.body.tools[0].type, /^web_search_/);
          if (id === "AR-web_search" || id === "AR-websearch") assert.doesNotMatch(text, /web_search_call|tool_use/);
          if (id === "AC-search" || id === "AD-search")
            assert.deepEqual(
              call.body.tools.map((t) => t.function.name),
              ["tool_search_tool_regex", "echo"],
            );
          if (["AR-tool_search", "AC-tool_search", "AR-search"].includes(id))
            assert.equal((call.body.tools[0].function ?? call.body.tools[0]).name, "tool_search_tool_regex");
          if (["AC-webfetch", "AR-webfetch", "AD-webfetch"].includes(id)) {
            const tool = call.body.tools[0].function ?? call.body.tools[0];
            assert.equal(tool.name, "web_fetch");
            assert.ok(tool.parameters.properties.url);
          }
          if (id === "AR-system_cached") {
            assert.equal(call.body.instructions, "be brief");
            assert.ok(!call.body.input.some((item) => item.role === "system"));
          }
          if (id === "AR-cc_bundle") assert.equal(call.body.reasoning.effort, "high");
          if (id === "AC-structured") assert.equal(call.body.response_format.type, "json_schema");
          if (id === "RC-prompt_cache_key") assert.equal(call.body.prompt_cache_key, "probe");
          if (id === "RC-reasoning" || id === "RC-codex") assert.equal(call.body.reasoning_effort, "high");
          if (id === "AG-cc_bundle") assert.equal(call.body.metadata, undefined);
          if (id === "GC-googleSearch") assert.deepEqual(call.body.web_search_options, {});
          if (id === "RC-encrypted" || id === "RA-encrypted")
            assert.doesNotMatch(JSON.stringify(call.body), /opaque-token/);
          if (id === "AC-defer" || id === "AD-defer" || id === "AC-defer_loading")
            assert.equal(call.body.tools[0].function.name, "echo");
          if (id === "RC-customTool") assert.equal(call.body.tools[0].function.name, "apply_patch");
          if (id === "AC-tool_choice") assert.equal(call.body.parallel_tool_calls, false);
          if (id === "RA-baseline") assert.equal(call.body.max_tokens, 1024);
          if (id === "RA-max_tokens") assert.equal(call.body.max_tokens, 135);
          if (id === "GC-temperature") assert.equal(call.body.temperature, 0.1);
          if (id === "RR-max_tokens") assert.equal(call.body.max_output_tokens, 135);
          if (id[0] === "R" && target !== "R") {
            assert.equal(
              value.output_text,
              id === "RA-web_search" || id === "RA-websearch" ? "OK (https://example.org/)" : "OK",
            );
            assert.ok(value.finish_reason);
          }
          for (const field of ["safeguards", "container", "safetySettings", "cachedContent"]) {
            if (!Object.hasOwn(body, field)) continue;
            if (id[0] === target) {
              assert.deepEqual(call.body[field], body[field], id);
            } else {
              assert.equal(Object.hasOwn(call.body, field), false, id);
              assert.deepEqual(call.body, baselines.get(id.slice(0, 2)), id);
            }
          }
          if (id === "RR-previous_response_id") assert.equal(call.body.previous_response_id, "resp_abc");
          if (
            id === "RC-previous_response_id" ||
            id === "RA-previous_response_id" ||
            (id.endsWith("-input_item") && target !== "R")
          )
            assert.match(JSON.stringify(call.body.messages), /OK/);
          if (id === "AC-reason_turn" || id === "AR-reason_turn")
            assert.doesNotMatch(JSON.stringify(call.body), /sig-ex/);
        } catch (e) {
          errors.push(id + " " + result.status + " " + e.message.slice(0, 200));
        }
      }
      assert.equal(errors.length, 0, errors.join("\n"));
      if (!extended) {
        // Keep the original plain-text fixture as a negative control alongside the valid JSON reply.
        invalidJsonReply = true;
        const { url, method, body } = cases.find((row) => row.id === "CA-response_format");
        const response = await fetch(endpoint + url, {
          method,
          headers: { authorization: "Bearer test-miwu", "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10000),
        });
        assert.equal(response.status, 502, await response.text());
      }
    },
  );

for (const native of [false, true]) test((native ? "Standalone " : "Managed ") + "Responses history on a Chat upstream is scoped to the authenticated key, honors store and supports deletion", async (t) => {
  const sent = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const part of req) chunks.push(part);
    sent.push(JSON.parse(Buffer.concat(chunks)));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: "chatcmpl_" + sent.length,
        object: "chat.completion",
        model: "chat",
        choices: [{ index: 0, message: { role: "assistant", content: "turn " + sent.length }, finish_reason: "stop" }],
        usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await stopRestai();
    server.closeAllConnections();
    server.close();
  });
  const config = createDefaultAppConfig();
  config.APIKEYS = [
    { id: "alpha", key: "alpha-key" },
    { id: "beta", key: "beta-key" },
  ];
  const start = native ? async providers => (await standalone(t, providers, {APIKEYS: config.APIKEYS})).endpoint : startRestai;
  const endpoint = await start(
    [
      {
        name: "Chat",
        type: types.C,
        models: ["chat"],
        baseUrl: "http://127.0.0.1:" + server.address().port + "/v1",
        api_key: "vendor",
      },
    ],
    config,
  );
  const call = (path, method, body, key = "alpha-key") =>
    fetch(endpoint + "/v1/responses" + path, {
      method,
      headers: { authorization: "Bearer " + key, "x-auth-api-key-id": "alpha", "content-type": "application/json" },
      body: body && JSON.stringify({ model: "Chat/chat", ...body }),
    });
  const create = async (body) => {
    const r = await call("", "POST", body);
    const text = await r.text();
    assert.equal(r.status, 200, text);
    return JSON.parse(text);
  };
  const first = await create({ input: "private input", store: true, conversation: "conv_private" });
  const path = "/" + first.id;
  assert.equal(first.store, true);
  assert.equal((await call(path, "GET", undefined, "beta-key")).status, 404);
  assert.equal((await call("", "POST", { input: "read", previous_response_id: first.id }, "beta-key")).status, 404);
  assert.equal((await call("", "POST", { input: "read", previous_response_id: "resp_unknown" })).status, 400);
  assert.equal(sent.length, 1);
  assert.equal((await (await call(path, "GET")).json()).output_text, "turn 1");
  assert.equal((await (await call(path + "/input_items", "GET")).json()).data[0].content, "private input");
  const next = await create({ input: "continue", conversation: { id: "conv_private" }, store: false });
  assert.equal(next.store, false);
  assert.deepEqual(
    sent[1].messages.map((m) => m.content),
    ["private input", "turn 1", "continue"],
  );
  assert.equal((await call("", "POST", { input: "read", previous_response_id: next.id })).status, 400);
  assert.equal((await (await call(path, "DELETE")).json()).deleted, true);
  assert.equal((await call("", "POST", { input: "read", previous_response_id: first.id })).status, 400);
  assert.equal(sent.length, 2);
});

test("hosted searches over SSE preserve text, completion and citations without asking clients to rerun the search", async (t) => {
  const mock = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    res.writeHead(200, { "content-type": "text/event-stream" });
    function emit(type, event) {
      res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...event }) + "\n\n");
    }
    if (req.url.endsWith("/messages")) {
      emit("message_start", {
        message: {
          id: "msg_web",
          model: body.model,
          role: "assistant",
          type: "message",
          content: [],
          usage: { input_tokens: 3, output_tokens: 0 },
        },
      });
      emit("content_block_start", {
        index: 0,
        content_block: { type: "server_tool_use", id: "srv_a", name: "web_search", input: {} },
      });
      emit("content_block_delta", {
        index: 0,
        delta: { type: "input_json_delta", partial_json: '{"query":"example"}' },
      });
      emit("content_block_stop", { index: 0 });
      emit("content_block_start", {
        index: 1,
        content_block: { type: "web_search_tool_result", tool_use_id: "srv_a", content: [] },
      });
      emit("content_block_stop", { index: 1 });
      emit("content_block_start", { index: 2, content_block: { type: "text", text: "" } });
      emit("content_block_delta", { index: 2, delta: { type: "text_delta", text: "Search answer" } });
      emit("content_block_delta", {
        index: 2,
        delta: {
          type: "citations_delta",
          citation: { type: "web_search_result_location", url: "https://example.org/" },
        },
      });
      emit("content_block_stop", { index: 2 });
      emit("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 4 } });
      emit("message_stop", {});
    } else {
      let sequence_number = 0;
      const send = (type, data) => emit("response." + type, { sequence_number: sequence_number++, ...data });
      const response = { id: "resp_web", object: "response", model: body.model, status: "in_progress", output: [] };
      send("created", { response });
      const search = { id: "ws_one", type: "web_search_call", status: "in_progress" };
      send("output_item.added", { output_index: 0, item: search });
      send("web_search_call.searching", { output_index: 0, item_id: search.id });
      search.status = "completed";
      send("web_search_call.completed", { output_index: 0, item_id: search.id });
      send("output_item.done", { output_index: 0, item: search });
      const part = { type: "output_text", text: "", annotations: [] };
      const item = { type: "message", role: "assistant", id: "msg_web", content: [] };
      send("output_item.added", { output_index: 1, item });
      const index = { item_id: item.id, output_index: 1, content_index: 0 };
      send("content_part.added", { ...index, part });
      part.text = "Search answer";
      send("output_text.delta", { ...index, delta: part.text });
      send("output_text.done", { ...index, text: part.text });
      send("content_part.done", { ...index, part });
      item.content.push(part);
      send("output_item.done", { output_index: 1, item });
      send("completed", {
        response: {
          ...response,
          status: "completed",
          output: [search, item],
          usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7 },
        },
      });
    }
    res.end();
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  t.after(async () => {
    await stopRestai();
    mock.closeAllConnections();
    mock.close();
  });
  const base = "http://127.0.0.1:" + mock.address().port;
  const endpoint = await startRestai([
    { name: "A", type: types.A, models: ["demoA"], baseUrl: base, api_key: "a" },
    { name: "R", type: types.R, models: ["demoR"], baseUrl: base + "/v1", api_key: "r" },
  ]);
  const probes = comparisonCases(false);
  for (const id of ["RA-web_search", "AR-web_search"]) {
    const { body, url } = probes.find((row) => row.id === id);
    const reply = await fetch(endpoint + url, {
      method: "POST",
      headers: { authorization: "Bearer test-miwu", "content-type": "application/json" },
      body: JSON.stringify({ ...body, stream: true }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await reply.text();
    assert.equal(reply.status, 200, data);
    assert.match(data, /Search answer/);
    assert.doesNotMatch(data, /response.failed|event: error|server_tool_use|web_search_call/);
    if (id === "RA-web_search") {
      assert.match(data, /response.completed/);
      assert.match(data, /https:\/\/example.org/);
    } else assert.match(data, /message_stop/);
  }
});
