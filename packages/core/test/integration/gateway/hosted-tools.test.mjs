import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { RemoteMcpRuntime, remoteDeclaration } from "@miwu/core/gateway/features/server-tool-mcp.ts";
import { parseSseEvents } from "@miwu/core/gateway/features/hosted-web-search/sse.ts";
import { hosted, png, invoke, names, methods } from "./hosted-tools-fixture.mjs";
import { createMcpClient } from "@miwu/core/mcp/mcp-client.ts";
import { agentToolsServer } from "@miwu/core/mcp/agent-tools-config.ts";

const call = ["miwu_mcp_lab_lookup", { id: "57" }];
const events = result => parseSseEvents(result).map(e => e.data).filter(Boolean);
const completed = result => typeof result === "string" ? events(result).find(e => e.type === "response.completed").response : result;

for (const stream of [false, true]) {
  test("Claude mcp_toolset selects remote tools, strips credentials and restores blocks, stream " + stream, async t => {
    const { post, calls, remote, serverUrl } = await hosted(t, (_, n) => n === 1 ? call : []);
    const result = await post("messages", { stream, max_tokens: 256, messages: [{ role: "user", content: "look up" }],
      mcp_servers: [{ type: "url", name: "lab", url: serverUrl, authorization_token: "caller-key" }],
      tools: [{ type: "mcp_toolset", mcp_server_name: "lab", default_config: { enabled: false }, configs: { lookup: { enabled: true } } }] });
    assert.deepEqual(names(calls[0]), [call[0]]);
    assert.doesNotMatch(JSON.stringify([calls, result]), /caller-key|remote-key|delete_record|mcp_servers/);
    assert.equal(methods(remote)[0].auth, "Bearer caller-key");
    assert.match(JSON.stringify(calls[1]), /issue-57/);
    const blocks = stream ? events(result).filter(e => e.type === "content_block_start").map(e => e.content_block) : result.content;
    assert.deepEqual(blocks.map(b => b.type), ["mcp_tool_use", "mcp_tool_result", "text"]);
    assert.equal(blocks[0].server_name, "lab");
    assert.equal(blocks[0].name, "lookup");
    assert.equal(blocks[0].id, blocks[1].tool_use_id);
    assert.equal(blocks[1].content[0].text, "issue-57");
  });

  test("Responses MCP approval pauses, binds to key and arguments, and cannot be replayed, stream " + stream, async t => {
    const { post, url, mcp, calls, remote } = await hosted(t, (_, n) => n === 1 ? call : []);
    const tools = [{ ...mcp, authorization: "caller-key" }];
    const answer = completed(await post("responses", { stream, store: true, input: "look up", tools }));
    assert.equal(calls.length, 1);
    assert.deepEqual(answer.output.map(item => item.type), ["mcp_list_tools", "mcp_approval_request"]);
    assert.equal(methods(remote).length, 0);
    const request = answer.output[1];
    const input = [{ type: "mcp_approval_response", approval_request_id: request.id, approve: true, arguments: '{"id":"bad"}' }];
    assert.equal((await invoke(url, { input, tools }, "test-codex")).status, 403);
    const result = await post("responses", { stream, tools, previous_response_id: answer.id, input });
    const item = completed(result).output.find(row => row.type === "mcp_call");
    assert.equal(item.output, "issue-57");
    assert.equal(item.approval_request_id, request.id);
    assert.doesNotMatch(JSON.stringify([calls, result]), /caller-key|remote-key|delete_record|mcp_approval_response/);
    assert.equal((await invoke(url, { input, tools })).status, 403);
    assert.equal(methods(remote).length, 1);
    assert.deepEqual(methods(remote)[0].params.arguments, { id: "57" });
  });

  test("Responses image generation and editing use the configured media API, stream " + stream, async t => {
    const { calls, post, media } = await hosted(t, (_, n) => n % 2 ? ["miwu_image_generation", { prompt: "blue" }] : []);
    const request = { stream, input: "draw", tools: [{ type: "image_generation" }], tool_choice: { type: "image_generation" } };
    const result = await post("responses", request);
    const output = completed(result).output;
    assert.equal(output[0].type, "image_generation_call");
    assert.equal(output[0].result, png, JSON.stringify({ output, media }));
    assert.equal(media[0].body.model, "pixel");
    assert.equal(media[0].auth, "Bearer image-secret");
    assert.match(media[0].path, /images\/generations/);
    const edit = await post("responses", { ...request, tools: [{ type: "image_generation", action: "edit" }],
      input: [{ role: "user", content: [{ type: "input_text", text: "edit" }, { type: "input_image", image_url: "data:image/png;base64," + png }] }] });
    assert.equal(completed(edit).output[0].action, "edit");
    assert.equal(completed(edit).output[0].result, png);
    assert.match(media[1].path, /images\/edits/);
    assert.match(JSON.stringify(media[1].body), /data:image\/png;base64/);
    assert.doesNotMatch(JSON.stringify(calls), /iVBOR|image-secret|localPath|accessToken/);
    if (stream) {
      assert.ok(events(result).some(e => e.type === "response.image_generation_call.completed"));
      assert.ok(!events(result).some(e => e.type.startsWith("response.web_search_call.")));
    }
  });
}

test("MCP tool list and approval filters honor read_only and deny unregistered or redirected targets", async t => {
  const { post, mcp, calls, remote, url } = await hosted(t, (_, n) => n === 1 ? call : []);
  for (const tool of [{ ...mcp, server_url: mcp.server_url + "?other" }, { ...mcp, server_label: "other" },
    { ...mcp, headers: { Authorization: "no" } }, { ...mcp, require_approval: "sometimes" }]) {
    assert.ok((await invoke(url, { tools: [tool], input: "look up" })).status >= 400);
  }
  assert.equal(remote.length, 0);
  assert.equal(calls.length, 0);
  const result = await post("responses", { input: "test", tools: [{ ...mcp, allowed_tools: { read_only: true },
    require_approval: { never: { tool_names: ["lookup"] } } }] });
  assert.equal(result.output[1].type, "mcp_call");
  assert.equal(result.output[1].output, "issue-57");
  assert.equal(methods(remote).length, 1);
  assert.deepEqual(names(calls[0]), [call[0]]);
});

test("MCP approval denial sends nothing to the server, and tool_choice none does not list", async t => {
  const { remote, post, mcp } = await hosted(t, (_, n) => n === 2 ? call : []);
  await post("responses", { tools: [mcp], input: "none", tool_choice: "none" });
  assert.equal(remote.length, 0);
  const answer = await post("responses", { tools: [mcp], input: "lookup" });
  const result = await post("responses", { tools: [mcp], input: [
    { type: "mcp_approval_response", approval_request_id: answer.output[1].id, approve: false }] });
  assert.equal(result.output[1].error, "approval_denied");
  assert.equal(methods(remote).length, 0);
});

test("profile MCP exposes image tools and Antigravity remote tools only with valid profile keys", async t => {
  const { config, url, media, remote } = await hosted(t, () => []);
  for (const agent of ["codex", "claude-code", "antigravity"]) {
    const client = createMcpClient(agentToolsServer(config, "test-" + agent, agent === "antigravity"));
    const list = await client.listTools();
    assert.deepEqual(list.map(item => item.name), ["generate_image", "edit_image",
      ...(agent === "antigravity" ? ["lab__lookup", "lab__delete_record"] : [])]);
    if (agent === "antigravity") {
      const result = await client.callTool("generate_image", { prompt: "circle" });
      const job = JSON.parse(result.content[0].text);
      assert.ok(job.artifact?.localPath, JSON.stringify(result));
      const edited = await client.callTool("edit_image", { prompt: "new color", images: [job.artifact.localPath] });
      assert.match(edited.content[0].text, /succeeded/);
      const issue = await client.callTool("lab__lookup", { id: "67" });
      assert.equal(issue.content[0].text, "issue-67");
    }
    await client.close();
  }
  assert.equal(media.length, 2);
  assert.equal(methods(remote).length, 1);
  assert.equal((await invoke(url, {}, "test-miwu", "/__miwu/toolhub/mcp")).status, 403);
});


test("Claude discovers deferred remote MCP tools with gateway discovery off", async t => {
  const { calls, post, remote, serverUrl } = await hosted(t, (_, n) => n === 1
    ? ["miwu_tool_search", { query: "lookup" }] : n === 2 ? call : [], c => { c.toolHub.enabled = false; });
  const answer = await post("messages", { max_tokens: 256, messages: [{ role: "user", content: "look up" }],
    mcp_servers: [{ type: "url", name: "lab", url: serverUrl }],
    tools: [{ type: "tool_search_tool_bm25_20251119", name: "tool_search_tool_bm25" },
      { type: "mcp_toolset", mcp_server_name: "lab", default_config: { defer_loading: true } }] });
  assert.deepEqual(names(calls[0]), ["miwu_tool_search"]);
  assert.deepEqual(names(calls[1]), ["miwu_tool_search", call[0]]);
  assert.equal(methods(remote).length, 1);
  assert.deepEqual(remote.filter(c => c.method === "tools/list").map(c => c.params), [{}, { cursor: "next" }]);
  assert.equal(answer.content[1].content[0].text, "issue-57");
});

test("Guessing an undiscovered name cannot run a remote MCP tool", async t => {
  const { remote, mcp, url } = await hosted(t, (_, n) => n === 1 ? call : []);
  const response = await invoke(url, { input: "test", tools: [{ ...mcp, require_approval: "never", defer_loading: true }] });
  await response.text();
  assert.equal(methods(remote).length, 0);
});

test("GPT Image uses JSON edits with the previous result, scoped by API key", async t => {
  const { post, media, url, calls } = await hosted(t, (_, n) => n % 2 ? ["miwu_image_generation", { prompt: "blue" }] : [],
    c => { c.toolHub.serverTools.imageModel = "paint/gpt-image-1"; });
  const image = { type: "image_generation", size: "1536x1024" };
  const answer = await post("responses", { input: "draw", store: true, tools: [image] });
  assert.deepEqual(media[0].body, { model: "gpt-image-1", prompt: "blue", size: "1536x1024" });
  const edit = { tools: [{ ...image, action: "edit" }], input: [{ type: "image_generation_call", id: answer.output[0].id },
    { role: "user", content: "make blue" }] };
  assert.equal((await invoke(url, edit, "test-codex")).status, 400);
  await post("responses", edit);
  await post("responses", { ...edit, previous_response_id: answer.id, input: "change again" });
  for (const call of media.slice(1)) {
    assert.match(call.path, /images\/edits/);
    assert.deepEqual(call.body.images, [{ image_url: "data:image/png;base64," + png }]);
  }
  assert.equal(media.length, 3);
  assert.doesNotMatch(JSON.stringify(calls), /iVBOR/);
});

test("Hosted image edits refuse non-inline images and model-supplied paths", async t => {
  const { url, media, post } = await hosted(t, (_, n) => n === 1 ? ["miwu_image_generation", { prompt: "ok", images: ["/tmp/local.png"] }] : []);
  for (const image_url of ["file:///tmp/local.png", "http://127.0.0.1/private", "data:image/png;base64,SGVsbG8="]) {
    const response = await invoke(url, { input: [{ role: "user", content: [{ type: "input_image", image_url }] }],
      tools: [{ type: "image_generation", action: "edit" }] });
    assert.equal(response.status, 400, image_url);
  }
  const answer = await post("responses", { input: "draw", tools: [{ type: "image_generation" }] });
  assert.equal(answer.output[0].status, "failed");
  assert.equal(media.length, 0);
});

test("Codex image turn uses ToolHub's default model, but a native profile override takes precedence", async t => {
  const { media, url } = await hosted(t, () => [], c => {
    c.profile.profiles.push({ agent: "codex", id: "pinned", name: "Pinned", model: "mock/third", enabled: true, scope: "miwu",
      codexNativeImageGeneration: true, codexNativeImageModel: "paint/gpt-image-1" });
    c.APIKEYS.push({ id: "profile:pinned", key: "pinned-secret", createdAt: new Date().toISOString() });
  });
  for (const [key, expected] of [["test-codex", "pixel"], ["pinned-secret", "gpt-image-1"]]) {
    const response = await fetch(url + "/v1/images/generations", { method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + key, "x-codex-image-turn-id": "turn-1" },
      body: JSON.stringify({ model: "gpt-image-2", prompt: "blue" }) });
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(media.at(-1).body.model, expected);
  }
});

test("SSE MCP uses the configured origin, reuses one session and closes the event stream", { timeout: 8000 }, async t => {
  const runtime = new RemoteMcpRuntime();
  let stream;
  let opened = 0;
  const received = [];
  const server = createServer(async (req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (req.url === "/foreign") return res.end("event: endpoint\ndata: http://localhost:1/foreign\n\n");
      opened++;
      stream = res;
      return res.write("event: endpoint\ndata: /post\n\n");
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const call = JSON.parse(raw);
    received.push({ method: call.method, authorization: req.headers.authorization });
    res.writeHead(202).end();
    if (!call.id) return;
    const result = call.method === "tools/list" ? { tools: [{ name: "status" }] } :
      call.method === "tools/call" ? { content: [{ type: "text", text: "ok" }] } :
      { protocolVersion: "2025-03-26", capabilities: { tools: {} } };
    stream.write("event: message\ndata: " + JSON.stringify({ jsonrpc: "2.0", id: call.id, result }) + "\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { await runtime.close(); server.closeAllConnections(); server.close(); });
  const list = path => {
    const url = "http://127.0.0.1:" + server.address().port + path;
    const cfg = { agent: { mcpServers: [{ name: "lab", url, transport: "sse", apiKey: "private" }] },
      toolHub: { serverTools: { remoteMcpServers: ["lab"] } } };
    return runtime.list("owner", remoteDeclaration(cfg, { server_label: "lab", server_url: url }), AbortSignal.timeout(5000));
  };
  await assert.rejects(list("/foreign"), /listing failed/);
  assert.deepEqual(received, []);
  const [[tool]] = await Promise.all([list("/sse"), list("/sse")]);
  assert.equal((await tool.call({})).content[0].text, "ok");
  assert.equal(opened, 1);
  assert.equal(received.filter(r => r.method === "tools/list").length, 1);
  assert.ok(received.every(r => r.authorization === "Bearer private"));
  const closed = once(stream, "close");
  await runtime.close();
  await closed;
});
