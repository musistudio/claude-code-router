import assert from "node:assert/strict";
import test from "node:test";
import { buildRouteScriptInput } from "@ccr/core/routing/route-script-context.ts";

function hasImage(part) {
  const input = buildRouteScriptInput({
    body: { contents: [{ role: "user", parts: [{ text: "Describe this" }, part] }] },
    headers: {},
    log: console,
    method: "POST",
    url: "/v1beta/models/gemini-2.5-pro:generateContent"
  });
  return input.summary.hasImage;
}

test("route script summaries detect inline Gemini images", () => {
  assert.equal(hasImage({ inlineData: { mimeType: "image/png", data: "AQID" } }), true);
  assert.equal(hasImage({ inline_data: { mime_type: "image/jpeg", data: "AQID" } }), true);
});

test("route script summaries detect Gemini image file references", () => {
  assert.equal(hasImage({ fileData: { mimeType: "image/webp", fileUri: "gs://bucket/photo" } }), true);
  assert.equal(hasImage({ file_data: { mime_type: "image/png", file_uri: "gs://bucket/photo" } }), true);
});

test("route script summaries distinguish other Gemini media from images", () => {
  assert.equal(hasImage({ inlineData: { mimeType: "audio/wav", data: "AQID" } }), false);
  assert.equal(hasImage({ file_data: { mime_type: "application/pdf", file_uri: "gs://bucket/doc" } }), false);
});
