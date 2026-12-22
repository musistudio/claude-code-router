import assert from "node:assert/strict";
import test from "node:test";
import { appendArchiveFooterToResponse } from "@ccr/core/gateway/context-archive/protocol.ts";

const FOOTER = "ARCHIVE-FOOTER";

function sse(...events) {
  return events
    .map((event) => `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`)
    .join("");
}

function chunk(delta, finishReason) {
  return {
    id: "chatcmpl-test",
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  };
}

function withFooter(raw) {
  return appendArchiveFooterToResponse(
    Buffer.from(raw, "utf8"),
    "openai_chat_completions",
    "text/event-stream",
    FOOTER
  ).toString("utf8");
}

test("archive footer is placed before the final chunk when earlier chunks send an empty finish_reason", () => {
  const output = withFooter(sse(
    chunk({ role: "assistant", content: "" }, ""),
    chunk({ content: "Hello" }, ""),
    chunk({}, "stop"),
    "[DONE]"
  ));

  const footerAt = output.indexOf(FOOTER);
  assert.ok(footerAt >= 0, "expected the footer in the response");
  assert.ok(output.indexOf("Hello") < footerAt, "footer must come after the streamed content");
  assert.ok(footerAt < output.indexOf('"stop"'), "footer must come before the final chunk");
  assert.ok(output.trimEnd().endsWith("data: [DONE]"), "stream must still end with [DONE]");
});

test("archive footer is placed before the final chunk when earlier chunks send a null finish_reason", () => {
  const output = withFooter(sse(
    chunk({ role: "assistant", content: "" }, null),
    chunk({ content: "Hello" }, null),
    chunk({}, "stop"),
    "[DONE]"
  ));

  const footerAt = output.indexOf(FOOTER);
  assert.ok(footerAt >= 0, "expected the footer in the response");
  assert.ok(output.indexOf("Hello") < footerAt, "footer must come after the streamed content");
  assert.ok(footerAt < output.indexOf('"stop"'), "footer must come before the final chunk");
});
