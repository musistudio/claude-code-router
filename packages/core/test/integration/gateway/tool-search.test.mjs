import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { WebSocket, WebSocketServer } from "ws";
import { startRestai, stopRestai } from "./restai-fixture.mjs";

import { fixture } from "./tool-search-fixture.mjs";

const schema = { type: "object", properties: { query: { type: "string" } }, required: ["query"] };
const names = body => body.tools.map(tool => tool.function.name);
const user = { role: "user", content: "look up a ticket" };
const deferred = ["lookup_ticket", "delete_repo"].map(name => ({ name, description: name, input_schema: schema, defer_loading: true }));

test("Claude Code searches locally then invokes a referenced tool on a Chat model", async t => {
  const { calls, post } = await fixture(t, (_, n) => [n === 1 ? "ToolSearch" : "lookup_ticket", { query: "ticket" }]);
  const tools = [{ name: "ToolSearch", description: "Search tools", input_schema: schema }, ...deferred];
  const first = await post("messages", { tools, max_tokens: 100, messages: [user] });
  assert.deepEqual(names(calls[0]), ["ToolSearch"]);
  const call = first.content.find(block => block.type === "tool_use");
  assert.equal(call.name, "ToolSearch");
  const second = await post("messages", { tools, max_tokens: 100, messages: [user, { role: "assistant", content: [call] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: [{ type: "tool_reference", tool_name: "lookup_ticket" }] }] }] });
  assert.deepEqual(names(calls[1]), ["ToolSearch", "lookup_ticket"]);
  assert.doesNotMatch(JSON.stringify(calls), /delete_repo|tool_reference|defer_loading/);
  assert.equal(second.content.find(block => block.type === "tool_use").name, "lookup_ticket");
});

for (const stream of [false, true]) {
  test("gateway searches a flat catalog and returns the real Claude tool, stream=" + stream, async t => {
    const { calls, post } = await fixture(t, (_, n) => [n === 1 ? "miwu_tool_search" : "lookup_ticket", { query: "ticket" }]);
    const result = await post("messages", { stream, tools: deferred, messages: [user], max_tokens: 100 });
    assert.equal(calls.length, 2, JSON.stringify(result));
    assert.deepEqual(names(calls[0]), ["miwu_tool_search"]);
    assert.deepEqual(names(calls[1]), ["miwu_tool_search", "lookup_ticket"]);
    assert.match(JSON.stringify(result), /lookup_ticket/);
    assert.doesNotMatch(JSON.stringify(result), /miwu_tool_search|delete_repo/);
  });

  test("Codex search calls, schemas and namespace round trip through Chat, stream=" + stream, async t => {
    const { calls, post } = await fixture(t, (body, n) => [n === 1 ? "tool_search" : names(body).at(-1), { query: "ticket" }]);
    const tools = [{ type: "tool_search", execution: "client", description: "Search", parameters: schema }];
    const first = await post("responses", { stream, input: [user], tools });
    const output = value => stream ? value.split("\n").filter(line => line.startsWith("data: {")).map(line => JSON.parse(line.slice(6)))
      .filter(e => e.type === "response.output_item.done").map(e => e.item) : value.output;
    assert.deepEqual(names(calls[0]), ["tool_search"]);
    const call = output(first).find(item => item.type === "tool_search_call");
    assert.ok(call, JSON.stringify(first));
    assert.equal(call.execution, "client");
    assert.deepEqual(call.arguments, { query: "ticket" });
    if (stream) assert.doesNotMatch(first, /response.function_call_arguments/);
    const found = { type: "tool_search_output", call_id: call.call_id, execution: "client", status: "completed",
      tools: [{ type: "namespace", name: "mcp__issues", tools: [{ type: "function", name: "lookup", description: "Tickets", parameters: schema }] }] };
    const second = await post("responses", { stream, tools, input: [user, call, found] });
    assert.equal(calls[1].tools.length, 2);
    assert.doesNotMatch(JSON.stringify(calls[1]), /tool_search_output|tool_search_call|"namespace"/);
    const real = output(second).find(item => item.type === "function_call");
    assert.equal(real?.name, "lookup", JSON.stringify(second));
    assert.equal(real.namespace, "mcp__issues");
    assert.equal(real.call_id, "call_2");
  });
}

test("Responses WebSocket preserves search across unstored turns on this connection only", { timeout: 15000 }, async t => {
  const server = createServer();
  const wss = new WebSocketServer({ server });
  const frames = [];
  wss.on("connection", ws => ws.on("message", data => {
    const frame = JSON.parse(data.toString());
    frames.push(frame);
    const name = frame.tools.at(-1).name;
    ws.send(JSON.stringify({ type: "response.completed", response: {
      id: "resp_" + frames.length, status: "completed", store: false, model: "third",
      output: [{ id: "fc_" + frames.length, type: "function_call", name, arguments: '{"query":"issues"}',
        call_id: "call_" + frames.length, status: "completed" }]
    } }));
  }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    await stopRestai();
    server.close();
  });
  const config = createDefaultAppConfig();
  config.toolHub.enabled = true;
  config.observability.requestLogs = true;
  const url = await startRestai([{ name: "mock", type: "openai_responses", api_key: "vendor", models: ["third"],
    supportsDeferredTools: false, baseUrl: "http://127.0.0.1:" + server.address().port + "/v1/responses" }], config);
  const ws = new WebSocket(url.replace(/^http/, "ws") + "/v1/responses", { headers: { authorization: "Bearer test-miwu" } });
  t.after(() => ws.terminate());
  await once(ws, "open");
  async function turn(input, previous_response_id) {
    const next = once(ws, "message", { signal: AbortSignal.timeout(4000) });
    ws.send(JSON.stringify({ type: "response.create", model: "mock/third", store: false, input, previous_response_id,
      tools: [{ type: "tool_search", execution: "client", parameters: schema }] }));
    const event = JSON.parse((await next)[0].toString());
    assert.equal(event.type, "response.completed", JSON.stringify(event));
    return event.response.output[0];
  }
  assert.equal((await turn("start")).type, "tool_search_call");
  const found = { type: "tool_search_output", call_id: "call_1", tools: [
    { type: "namespace", name: "issues", tools: [{ type: "function", name: "list", parameters: schema }] }
  ] };
  assert.equal((await turn([found], "resp_1")).namespace, "issues");
  assert.equal(frames[1].input[0].type, "function_call_output");
  assert.equal((await turn([{ type: "function_call_output", call_id: "call_2", output: "done" }], "resp_2")).name, "list");
  assert.equal((await turn("new thread")).type, "tool_search_call");
  assert.equal(frames[3].tools.length, 1);
});

test("gateway resolves a Responses namespace and hands off the real function call", async t => {
  const { post, calls } = await fixture(t, (body, n) =>
    [n === 1 ? "miwu_tool_search" : names(body).at(-1), { query: "ticket" }]);
  const result = await post("responses", { input: "find a ticket", tools: [
    { type: "tool_search" }, { type: "namespace", name: "issues", defer_loading: true,
      tools: deferred.map(t => ({ type: "function", name: t.name, description: t.description, parameters: schema })) }
  ] });
  assert.deepEqual(names(calls[0]), ["miwu_tool_search"]);
  assert.equal(calls[1].tools.length, 2);
  assert.doesNotMatch(JSON.stringify(calls), /delete_repo|defer_loading/);
  const tool = result.output.find(item => item.type === "function_call");
  assert.equal(tool.namespace, "issues");
  assert.equal(tool.name, "lookup_ticket");
});

test("local search stops offering the synthetic function after four misses", async t => {
  const { post, calls } = await fixture(t, body =>
    names(body).includes("miwu_tool_search") ? ["miwu_tool_search", { query: "unrelated" }] : []);
  const tools = [{ name: "Read", input_schema: schema }, ...deferred];
  await post("messages", { messages: [user], max_tokens: 100, tools });
  assert.equal(calls.length, 5);
  assert.deepEqual(names(calls.at(-1)), ["Read"]);
});

test("previous_response_id restores client search input without replaying the flat wire aliases", async t => {
  const { calls, post } = await fixture(t, (body, n) => [n === 1 ? "tool_search" : names(body).at(-1), { query: "tickets" }]);
  const tools = [{ type: "tool_search", execution: "client", parameters: schema }];
  const first = await post("responses", { tools, input: "find tickets", store: true });
  const call = first.output.find(item => item.type === "tool_search_call");
  const found = { type: "tool_search_output", call_id: call.call_id, execution: "client",
    tools: [{ type: "namespace", name: "tickets", tools: [{ type: "function", name: "list", parameters: schema }] }] };
  const next = await post("responses", { tools, input: [found], previous_response_id: first.id });
  assert.equal(next.output.find(item => item.type === "function_call").namespace, "tickets");
  assert.deepEqual(calls[1].messages.map(item => item.role), ["user", "assistant", "tool"]);
  assert.equal(calls[1].messages[2].tool_call_id, call.call_id);
});
