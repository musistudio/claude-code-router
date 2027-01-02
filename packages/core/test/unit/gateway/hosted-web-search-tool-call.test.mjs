import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import {
  hostedWebSearchProtocolResponseStream,
  transformOpenAiChatHostedWebSearchSseText,
  transformOpenAiResponsesHostedWebSearchSseText
} from "@ccr/core/gateway/features/hosted-web-search/index.ts";

const answerPattern = /Based on the search results/;

const webSearchRecords = [{
  engine: "test",
  query: "gold price today",
  results: [{ content: "Spot gold traded near $3,340 per ounce.", snippet: "Spot gold traded near $3,340 per ounce.", title: "Gold price", url: "https://example.test/gold" }],
  searchUrl: "https://example.test/search"
}];

async function bridge(protocol, contentType, body) {
  const bytes = Buffer.from(body, "utf8");
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 17) {
    chunks.push(bytes.subarray(offset, offset + 17));
  }
  const stream = hostedWebSearchProtocolResponseStream(
    Readable.from(chunks),
    new Headers({ "content-type": contentType }),
    {
      protocol,
      queryHint: "gold price today",
      records: webSearchRecords,
      requestId: "req-tool",
      sinceMs: 0,
      toolName: "web_search"
    },
    { recentBrowserWebSearchResults: () => [] }
  );
  const output = [];
  for await (const chunk of stream) {
    output.push(Buffer.from(chunk));
  }
  return Buffer.concat(output).toString("utf8");
}

async function bridgeJson(protocol, value) {
  return JSON.parse(await bridge(protocol, "application/json", JSON.stringify(value)));
}

function sse(values) {
  return [...values.map((value) => `data: ${JSON.stringify(value)}`), "data: [DONE]"].join("\n\n") + "\n\n";
}

function sseData(text) {
  return text.split("\n\n")
    .flatMap((block) => block.split("\n"))
    .filter((line) => line.startsWith("data: ") && line !== "data: [DONE]")
    .map((line) => JSON.parse(line.slice("data: ".length)));
}

const toolCall = { id: "call_1", type: "function", function: { name: "run", arguments: "{}" } };

const chatToolMessages = [
  ["tool_calls", { tool_calls: [toolCall] }, "tool_calls"],
  ["tool_calls cut off by the token limit", { tool_calls: [toolCall] }, "length"],
  ["function_call", { function_call: toolCall.function }, "function_call"]
];

for (const [name, fields, finishReason] of chatToolMessages) {
  const response = {
    id: "chatcmpl_1",
    object: "chat.completion",
    choices: [{ index: 0, message: { role: "assistant", content: null, ...fields }, finish_reason: finishReason }]
  };
  const chunks = [
    {
      id: "chatcmpl_1",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: { role: "assistant", ...fields }, finish_reason: null }]
    },
    {
      id: "chatcmpl_1",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: {}, finish_reason: finishReason }]
    }
  ];

  test(`Hosted web search OpenAI chat JSON keeps a turn with only ${name}`, async () => {
    assert.deepEqual(await bridgeJson("openai_chat_completions", response), response);
  });

  test(`Hosted web search OpenAI chat SSE keeps a turn with only ${name}`, async () => {
    const output = await bridge("openai_chat_completions", "text/event-stream", sse(chunks));

    assert.deepEqual(sseData(output), chunks);
    assert.deepEqual(
      sseData(transformOpenAiChatHostedWebSearchSseText(sse(chunks), webSearchRecords, "gold price today")),
      chunks
    );
  });
}

const responsesToolItems = [
  { id: "fc_1", type: "function_call", call_id: "call_1", name: "run", arguments: "{}", status: "completed" },
  { id: "ctc_1", type: "custom_tool_call", call_id: "call_1", name: "apply_patch", input: "patch", status: "completed" },
  { id: "cu_1", type: "computer_call", call_id: "call_1", action: { type: "screenshot" }, status: "completed" },
  { id: "lsh_1", type: "local_shell_call", call_id: "call_1", action: { type: "exec", command: ["pwd"] }, status: "completed" },
  { id: "apc_1", type: "apply_patch_call", call_id: "call_1", operation: { type: "delete_file", path: "a" }, status: "completed" }
];

for (const item of responsesToolItems) {
  for (const status of ["completed", "incomplete"]) {
    const response = {
      id: "resp_1",
      status,
      ...(status === "incomplete" ? { incomplete_details: { reason: "max_output_tokens" } } : {}),
      output: [item]
    };
    const created = { type: "response.created", response: { id: "resp_1", status: "in_progress", output: [] } };
    const completed = { type: "response.completed", response };
    const itemEvents = [
      { type: "response.output_item.added", output_index: 0, item },
      { type: "response.output_item.done", output_index: 0, item }
    ];

    test(`Hosted web search OpenAI Responses JSON keeps a turn with only ${item.type} and status ${status}`, async () => {
      const transformed = await bridgeJson("openai_responses", response);

      assert.deepEqual(transformed.output.map((entry) => entry.type), ["web_search_call", item.type]);
      assert.deepEqual({ ...transformed, output: response.output }, response);
    });

    test(`Hosted web search OpenAI Responses SSE keeps a turn with only ${item.type} and status ${status}`, async () => {
      for (const events of [[created, ...itemEvents, completed], [created, completed]]) {
        const output = await bridge("openai_responses", "text/event-stream", sse(events));

        assert.deepEqual(sseData(output), events);
        assert.deepEqual(
          sseData(transformOpenAiResponsesHostedWebSearchSseText(sse(events), webSearchRecords, "req-tool", "gold price today")),
          events
        );
      }
    });
  }
}

test("Hosted web search OpenAI Responses SSE keeps an incomplete turn with text and a tool call", async () => {
  const response = {
    id: "resp_1",
    status: "incomplete",
    incomplete_details: { reason: "max_output_tokens" },
    output: [
      { id: "msg_1", type: "message", role: "assistant", content: [{ type: "output_text", text: "Checking." }] },
      responsesToolItems[0]
    ]
  };
  const body = sse([
    { type: "response.output_text.delta", output_index: 0, delta: "Checking." },
    { type: "response.output_item.done", output_index: 1, item: responsesToolItems[0] },
    { type: "response.completed", response }
  ]);

  for (const output of [
    await bridge("openai_responses", "text/event-stream", body),
    transformOpenAiResponsesHostedWebSearchSseText(body, webSearchRecords, "req-tool", "gold price today")
  ]) {
    const completed = sseData(output).at(-1).response;

    assert.equal(completed.status, "incomplete");
    assert.deepEqual(completed.incomplete_details, response.incomplete_details);
    assert.deepEqual(completed.output, response.output);
    assert.doesNotMatch(output, answerPattern);
  }
});

test("Hosted web search OpenAI chat still answers a turn with neither text nor tool call", async () => {
  const transformed = await bridgeJson("openai_chat_completions", {
    choices: [{ index: 0, message: { role: "assistant", content: "", tool_calls: [] }, finish_reason: "length" }]
  });
  const output = await bridge("openai_chat_completions", "text/event-stream", sse([
    { choices: [{ index: 0, delta: { role: "assistant", tool_calls: [] }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: "length" }] }
  ]));

  assert.match(transformed.choices[0].message.content, answerPattern);
  assert.equal(transformed.choices[0].finish_reason, "stop");
  assert.match(output, answerPattern);
  assert.match(output, /"finish_reason":"stop"/);
});

test("Hosted web search OpenAI Responses still answers a turn with neither text nor tool call", async () => {
  const response = {
    id: "resp_1",
    status: "incomplete",
    incomplete_details: { reason: "max_output_tokens" },
    output: [{ id: "ws_1", type: "web_search_call", status: "completed" }]
  };
  const transformed = await bridgeJson("openai_responses", response);
  const output = await bridge("openai_responses", "text/event-stream", sse([
    { type: "response.output_item.done", output_index: 0, item: response.output[0] },
    { type: "response.completed", response }
  ]));

  assert.deepEqual(transformed.output.map((entry) => entry.type), ["message", "web_search_call"]);
  assert.match(transformed.output[0].content[0].text, answerPattern);
  assert.equal(transformed.status, "completed");
  assert.match(output, answerPattern);
  assert.match(output, /"status":"completed","output"/);
});
