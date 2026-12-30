import assert from "node:assert/strict";
import test from "node:test";
import type { RequestLogBody, RequestLogEntry } from "@miwu/core/contracts/app";
import { LogDetailCache } from "@miwu/ui/pages/home/shared/log-detail-cache.ts";
import { jsonArrayEntryCount } from "@miwu/ui/pages/home/shared/log-json-preview.ts";
import type { LogBodyWorkerRequest, LogBodyWorkerResponse } from "@miwu/ui/pages/home/shared/log-body-worker-protocol.ts";
import { formatLogBodyForWorker, prepareLogBodyForWorker, logBodyFullTextLimit, logBodyPreviewTextLimit } from "@miwu/ui/pages/home/shared/log-body-worker-protocol.ts";
import { formatRouteTracePath } from "@miwu/ui/pages/home/shared/network.ts";
import { logBodyModel, parseLogStreamPayloads } from "@miwu/ui/pages/home/shared/logs.ts";

test("log detail cache bounds completed entries and keeps pending request identities", () => {
  const cache = new LogDetailCache();
  const item = { id: 0 } as RequestLogEntry;
  const pending = { item, loading: true };
  cache.set(0, pending);
  const entry = (id: number, text = "") => ({
    item: { id } as RequestLogEntry,
    detail: { id, requestBody: { text }, responseBody: { text } } as RequestLogEntry
  });
  for (let id = 1; id <= 100; id++) cache.set(id, entry(id));
  const first = cache.get(1);
  cache.set(101, entry(101));
  assert.equal(cache.get(1), first);
  assert.equal(cache.get(2), undefined);
  const large = "x".repeat(128 * 1024);
  for (let id = 1; id <= 16; id++) cache.set(id, entry(id, large));
  cache.set(2, entry(2, large));
  assert.ok(cache.get(1), "replacing an entry releases its previous size");
  cache.set(17, entry(17, large));
  assert.equal(cache.get(3), undefined);
  assert.ok(cache.get(1));
  cache.clearCompleted();
  assert.equal(cache.get(1), undefined);
  assert.equal(cache.get(0), pending);
  const newer = { item: { ...item, statusCode: 200 }, loading: true };
  cache.set(0, newer);
  assert.equal(cache.get(0), newer);
  cache.delete(0);
  assert.equal(cache.get(0), undefined);
});

test("stream model extraction uses the first model without dropping events from the body viewer", () => {
  const text = [
    "event: item",
    "data: invalid",
    "data: {\"response\":{\"model\":\"first\"}}",
    "{\"model\":\"second\"}",
    "data: [DONE]"
  ].join("\r\n");
  const model = (value: string) => logBodyModel({ encoding: "utf8", sizeBytes: value.length, text: value, truncated: false });
  assert.equal(model(text), "first");
  assert.equal(model('data: {"modelVersion":"v2"}'), "v2");
  assert.equal(model('{"model":"single"}'), "single");
  assert.equal(model('{"other":"single"}'), undefined);
  assert.deepEqual(parseLogStreamPayloads(text), [{ response: { model: "first" } }, { model: "second" }]);
});

test("route trace paths use request and response dotted notation", () => {
  assert.equal(
    formatRouteTracePath({ path: "/body/model", scope: "body" }),
    "request.body.model"
  );
  assert.equal(
    formatRouteTracePath({ path: "/headers/content-type", scope: "headers" }),
    "request.header.content-type"
  );
  assert.equal(
    formatRouteTracePath({ path: "/response/body/output/0/text", scope: "body" }),
    "response.body.output.0.text"
  );
  assert.equal(
    formatRouteTracePath({ path: "/response/headers/x-request-id", scope: "headers" }),
    "response.header.x-request-id"
  );
  assert.equal(
    formatRouteTracePath({ path: "/routing/model", scope: "routing" }),
    "request.routing.model"
  );
  assert.equal(
    formatRouteTracePath({ path: "/url", scope: "url" }),
    "request.url"
  );
});

test("request log preview bodies still format parseable JSON as JSON", () => {
  const body: RequestLogBody = {
    bodyRef: "preview-json-body",
    contentType: "application/json",
    encoding: "utf8",
    preview: true,
    sizeBytes: 512 * 1024,
    text: JSON.stringify({ messages: [{ role: "user", content: "hello" }], model: "test-model" }),
    truncated: false
  };

  const view = formatLogBodyForWorker(body, "preview", 256 * 1024, 160 * 1024);
  assert.equal(view.preview, true);
  assert.deepEqual(view.json, {
    messages: [{ role: "user", content: "hello" }],
    model: "test-model"
  });
  assert.match(view.text, /"model": "test-model"/);
});

test("body worker sends the formatted text once and can filter and restore it", async () => {
  const responses: LogBodyWorkerResponse[] = [];
  const worker = {
    onmessage: (_: { data: LogBodyWorkerRequest }) => {},
    postMessage: (message: LogBodyWorkerResponse) => responses.push(structuredClone(message))
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "self");
  Object.defineProperty(globalThis, "self", { configurable: true, value: worker });
  try {
    await import("@miwu/ui/pages/home/shared/log-body.worker.ts");
  } finally {
    if (previous) Object.defineProperty(globalThis, "self", previous);
    else Reflect.deleteProperty(globalThis, "self");
  }

  const base = { bodyKey: "test", mode: "full" } as const;
  const text = JSON.stringify({ model: "abc", other: "x".repeat(128 * 1024) });
  worker.onmessage({ data: {
    ...base, id: 1, kind: "format", query: "",
    body: { encoding: "utf8", text, sizeBytes: text.length, truncated: false }
  } });
  worker.onmessage({ data: { ...base, id: 2, kind: "filter", query: "model" } });
  worker.onmessage({ data: { ...base, id: 3, kind: "filter", query: "  " } });
  worker.onmessage({ data: { ...base, id: 4, kind: "filter", query: "model", bodyKey: "stale" } });
  const [formatted, matching, cleared, stale] = responses;
  assert.equal(formatted.kind, "format-result");
  assert.equal(formatted.visible, undefined);
  assert.equal(formatted.text, JSON.stringify(JSON.parse(text), null, 2));
  assert.equal(matching.kind, "filter-result");
  assert.equal(matching.visible, '  "model": "abc",');
  assert.equal(cleared.kind, "filter-result");
  assert.equal(cleared.visible, undefined);
  assert.equal(stale.kind, "error");

  const huge = JSON.stringify(Array.from({ length: 900 }, (_, index) => ({ index })));
  worker.onmessage({ data: {
    ...base, id: 5, kind: "format", query: "",
    body: { encoding: "utf8", text: huge, sizeBytes: huge.length, truncated: false }
  } });
  const large = responses[4];
  assert.equal(large.kind, "format-result");
  assert.ok(Array.isArray(large.json));
  assert.equal(large.json.length, 80);
  assert.equal(jsonArrayEntryCount(large.json), 900);
  assert.equal(large.text, JSON.stringify(JSON.parse(huge), null, 2));
  worker.onmessage({ data: { ...base, bodyKey: "restored", id: 6, kind: "filter", query: "899", text: large.text } });
  worker.onmessage({ data: { ...base, bodyKey: "restored", id: 7, kind: "filter", query: "898" } });
  for (const [index, value] of [[5, "899"], [6, "898"]] as const) {
    const result = responses[index];
    assert.equal(result.kind, "filter-result");
    assert.equal(result.visible, `    "index": ${value}`);
  }
});

test("preview mode truncates an over-large JSON text body instead of parsing it", () => {
  const hugeText = JSON.stringify({
    model: "test-model",
    messages: Array.from({ length: 4000 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `message body number ${i} `.repeat(20)
    }))
  });
  // Far beyond previewTextLimit, simulating a real ~308KB request body (issue #1694)
  assert.ok(hugeText.length > 300 * 1024, "fixture should exceed 300KB");

  const body: RequestLogBody = {
    bodyRef: "large-json-body",
    contentType: "application/json",
    encoding: "utf8",
    preview: true,
    sizeBytes: hugeText.length,
    text: hugeText,
    truncated: false
  };

  const view = formatLogBodyForWorker(body, "preview", 256 * 1024, 160 * 1024);
  assert.equal(view.preview, true);
  // Over-length text is truncated instead of fully parsed/pretty-printed, avoiding the worker crash
  assert.equal(view.json, undefined);
  assert.ok(view.text.length < hugeText.length, "should be truncated");
  assert.match(view.text, /characters omitted from preview/);
});


test("#1945 full mode bounds formatting and the worker transport for huge JSON", () => {
  const body: RequestLogBody = { contentType: "application/json", encoding: "utf8", sizeBytes: 0, truncated: false,
    text: JSON.stringify({ messages: Array.from({ length: 120000 }, () => ({ role: "user", content: "large body" })) }) };
  assert.ok(body.text.length > logBodyFullTextLimit);
  const result = formatLogBodyForWorker(body, "full");
  assert.equal(result.json, undefined);
  assert.equal(result.preview, true);
  assert.ok(result.text.length < logBodyPreviewTextLimit + 200);
  for (const mode of ["preview", "full"] as const) {
    const transported = prepareLogBodyForWorker(body, mode)!;
    assert.equal(transported.preview, true);
    assert.ok(transported.text.length < logBodyPreviewTextLimit + 200);
    assert.equal(transported.sizeBytes, body.text.length);
    assert.equal(formatLogBodyForWorker(transported, mode).preview, true);
  }
  assert.ok(!body.preview, "transport preparation must not mutate the stored body");
});
