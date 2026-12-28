import assert from "node:assert/strict";
import test from "node:test";
import { runVirtualModel } from "@miwu/core/gateway/core-runtime/restai-virtual.ts";

function harness(streamMode, callTool, clientToolsPolicy = "deny") {
  const plugins = { discoverTools: async () => [{ definition: { name: "echo" }, client: { callTool } }] };
  const profile = { execution: { mode: "tool_loop", clientToolsPolicy, streamMode, matchMultimodal: true },
    tools: [{ name: "echo", visibility: "internal" }] };
  return (protocol, request, dispatch) => runVirtualModel(plugins, profile, protocol, request, undefined, dispatch);
}

const sse = event => new Response("data: " + JSON.stringify(event) + "\n\n", { headers: { "content-type": "text/event-stream" } });

for (const [protocol, event] of [
  ["anthropic_messages", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "c", name: "echo", input: {} } }],
  ["openai_chat_completions", { choices: [{ delta: { tool_calls: [{ index: 0, id: "c", function: { name: "echo", arguments: "{}" } }] } }] }],
  ["openai_responses", { type: "response.output_item.done", item: { type: "function_call", name: "echo", arguments: "{}", call_id: "c" } }],
  ["gemini_generate_content", { candidates: [{ content: { parts: [{ functionCall: { name: "echo", args: {} } }] } }] }]
]) {
  test("Fusion skips internal tools after a truncated " + protocol + " stream", async () => {
    for (const mode of ["buffered", "optimistic"]) {
      let invoked = false;
      const run = harness(mode, () => { invoked = true; throw new Error("unexpected side effect"); });
      const response = await run(protocol, { stream: true }, () => sse(event));
      const text = await response.text();
      assert.equal(invoked, false);
      assert.ok(response.status === 502 || text.includes("error"), text);
      assert.doesNotMatch(text, /echo/);
    }
  });
}

test("Fusion keeps image data out of the model and resolves nested media references for its internal MCP tool", async () => {
  const request = { messages: [{ role: "user", content: [
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "YWJj" } }
  ] }] };
  let seen;
  const run = harness("buffered", (name, args) => {
    seen = { name, args };
    return { content: [{ type: "text", text: "image description" }] };
  });
  let turns = 0;
  const result = await run("anthropic_messages", request, body => {
    assert.doesNotMatch(JSON.stringify(body), /YWJj/);
    if (++turns === 1) {
      const ref = body.messages[0].content[0].text.split(" ")[0];
      return Response.json({ content: [{ type: "tool_use", id: "c", name: "echo", input: { images: [ref] } }] });
    }
    assert.equal(body.messages.at(-1).content[0].content, "image description");
    return Response.json({ content: [{ type: "text", text: "done" }] });
  });
  assert.equal(result.status, 200);
  assert.deepEqual(seen, { name: "echo", args: { images: ["data:image/jpeg;base64,YWJj"] } });
  assert.equal(request.messages[0].content[0].type, "image");
});

for (const mode of ["buffered", "optimistic"]) {
  test("Fusion handles mixed Messages calls once in " + mode + " mode", async () => {
    const executed = [];
    const run = harness(mode, name => {
      executed.push(name);
      return { content: [{ type: "text", text: "MCP result" }] };
    }, "allow");
    const content = [
      { type: "tool_use", name: "echo", id: "private", input: {} },
      { type: "tool_use", name: "calendar", id: "visible", input: {} }
    ];
    const events = [
      { type: "message_start", message: { id: "m" } },
      ...content.flatMap((block, index) => [
        { type: "content_block_start", index, content_block: block },
        { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify({ index }) } },
        { type: "content_block_stop", index }
      ]),
      { type: "message_delta", delta: { stop_reason: "tool_use" } },
      { type: "message_stop" }
    ];
    const stream = events.map(data => "event: " + data.type + "\ndata: " + JSON.stringify(data) + "\n\n").join("");
    let turns = 0;
    for (const streaming of [false, true]) {
      const response = await run("anthropic_messages", { tools: [{ name: "calendar" }], stream: streaming }, () => {
        assert.ok(++turns <= 2);
        return streaming ? new Response(stream, { headers: { "content-type": "text/event-stream" } }) : Response.json({ content });
      });
      const text = await response.text();
      assert.equal(response.status, 200, text);
      assert.match(text, /MCP result/);
      assert.match(text, /calendar/);
      assert.match(text, /visible/);
      assert.doesNotMatch(text, /echo|private/);
      if (streaming) {
        assert.equal(text.match(/input_json_delta/g)?.length, 1);
        assert.equal(text.match(/event: message_stop/g)?.length, 1);
      }
    }
    assert.deepEqual(executed, ["echo", "echo"]);
    assert.equal(turns, 2);
  });
}

test("Fusion preserves split Chat client arguments and reindexes client calls after internal calls", async () => {
  const run = harness("optimistic", () => ({ content: [{ type: "text", text: "tool output" }] }), "allow");
  const tools = [{ type: "function", function: { name: "calendar" } }];
  const chunks = [
    [{ index: 0, id: "private", function: { name: "echo" } }, { index: 1, id: "visible", function: { name: "calendar" } }],
    [{ index: 0, function: { arguments: '{"hidden":1}' } }, { index: 1, function: { arguments: '{"year":2026}' } }]
  ].map(tool_calls => "data: " + JSON.stringify({ choices: [{ delta: { tool_calls } }] }) + "\n\n");
  const response = await run("openai_chat_completions", { tools, stream: true }, () =>
    new Response(chunks.join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } }));
  const text = await response.text();
  assert.doesNotMatch(text, /private|hidden|echo|error/);
  const [first, second] = text.split("\n\n").slice(0, 2).map(raw => JSON.parse(raw.slice(6)).choices[0].delta);
  assert.equal(first.content, "tool output");
  assert.equal(first.tool_calls[0].id, "visible");
  assert.equal(second.tool_calls[0].index, 0);
  assert.equal(second.tool_calls[0].function.arguments, '{"year":2026}');
});

test("Fusion returns only the client tool and the internal result in Responses and Gemini", async () => {
  const run = harness("buffered", () => ({ content: [{ type: "text", text: "tool output" }] }), "allow");
  const output = ["echo", "calendar"].map(name => ({
    type: "function_call", id: "fc_" + name, name, call_id: "call_" + name, arguments: "{}"
  }));
  const parts = output.map(({ name }) => ({ functionCall: { name, args: {} } }));
  for (const [protocol, tool, reply] of [
    ["openai_responses", { type: "function", name: "calendar" }, { output }],
    ["gemini_generate_content", { functionDeclarations: [{ name: "calendar" }] },
      { candidates: [{ content: { parts }, finishReason: "STOP" }] }]
  ]) {
    for (const stream of [false, true]) {
      const response = await run(protocol, { tools: [tool], stream }, () =>
        stream ? sse(protocol === "openai_responses" ? { type: "response.completed", response: reply } : reply) : Response.json(reply));
      const text = await response.text();
      assert.equal(response.status, 200);
      assert.match(text, /tool output/);
      assert.match(text, /calendar/);
      assert.doesNotMatch(text, /echo/);
    }
  }
});

test("Fusion rejects safeguards and disallowed client tools before starting MCP or calling the upstream", async () => {
  const forbidden = () => assert.fail("untrusted input reached a tool or the provider");
  const profile = { execution: { mode:"tool_loop", clientToolsPolicy:"deny" }, tools:[{name:"echo",visibility:"internal"}] };
  for (const request of [{safeguards:{}}, {tools:[{name:"client"}]}]) {
    const response = await runVirtualModel({discoverTools:forbidden},profile,"anthropic_messages",request,undefined,forbidden);
    assert.equal(response.status,400);
  }
});
