import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { normalizeGrokProviderMediaCapabilities } from "@miwu/core/agents/local-providers/grok.ts";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { GatewayMediaExecutor } from "@miwu/core/media/executors.ts";
import { MediaService, mediaServiceForTest, resolveProviderMediaTarget } from "@miwu/core/media/service.ts";
import { mediaMcpToolDefinition } from "@miwu/core/media/tools.ts";
import { MEDIA_ARTIFACT_PATH_PREFIX, handleMediaArtifactRequest, handleMediaToolsMcpRequest } from "@miwu/core/mcp/grok-media-mcp.ts";
import { waitForTcpListener } from "../../support/loopback-listener.mjs";

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("miwu-grok-media-test")
]);
const mp4 = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from("ftyp"),
  Buffer.from("mp42miwu-grok-media-test")
]);

test("media tools bind profile-specific runtime names to gateway media models", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-media-bindings-"));
  const config = mediaConfig("https://media.example");
  const service = new MediaService(root);
  service.start(config, "http://127.0.0.1:3456");
  t.after(async () => {
    await service.stop();
    rmSync(root, { force: true, recursive: true });
  });

  assert.deepEqual(service.toolBindings(), [
    { modelSelector: "Media Provider/grok-imagine-image-quality", name: "image_generate_test", operation: "image-generate" },
    { modelSelector: "Media Provider/grok-imagine-image-quality", name: "image_edit_test", operation: "image-edit" },
    { modelSelector: "Media Provider/grok-imagine-video", name: "video_generate_test", operation: "video-generate", protocol: "xai_video_generations" },
    { modelSelector: "Media Provider/grok-imagine-video", name: "media_job_get_test", operation: "job-get" },
    { modelSelector: "Media Provider/grok-imagine-video", name: "media_job_cancel_test", operation: "job-cancel" }
  ]);
  const target = resolveProviderMediaTarget(config, "Media Provider/grok-imagine-image-quality");
  assert.deepEqual({ model: target.model, providerName: target.providerName }, {
    model: "grok-imagine-image-quality",
    providerName: "Media Provider"
  });
  assert.match(target.providerSelector, /::openai_image_generations::cred:/);
  assert.equal(target.providerBaseUrl, "https://media.example/v1");
});

test("media tools bind fallback and retry settings to generation tools", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-media-fallback-bindings-"));
  const config = mediaConfig("https://media.example");
  config.Providers[0].models.push("grok-imagine-image-backup", "grok-imagine-video-backup");
  config.virtualModelProfiles[0].metadata.fusionMedia.imageFallbackModelSelectors = ["Media Provider/grok-imagine-image-backup"];
  config.virtualModelProfiles[0].metadata.fusionMedia.imageRetryCount = 2;
  config.virtualModelProfiles[0].metadata.fusionMedia.videoFallbackModelSelectors = ["Media Provider/grok-imagine-video-backup"];
  config.virtualModelProfiles[0].metadata.fusionMedia.videoRetryCount = 1;
  const service = new MediaService(root);
  service.start(config, "http://127.0.0.1:3456");
  t.after(async () => {
    await service.stop();
    rmSync(root, { force: true, recursive: true });
  });

  assert.deepEqual(service.toolBindings(), [
    {
      fallbackModelSelectors: ["Media Provider/grok-imagine-image-backup"],
      modelSelector: "Media Provider/grok-imagine-image-quality",
      name: "image_generate_test",
      operation: "image-generate",
      retryCount: 2
    },
    {
      fallbackModelSelectors: ["Media Provider/grok-imagine-image-backup"],
      modelSelector: "Media Provider/grok-imagine-image-quality",
      name: "image_edit_test",
      operation: "image-edit",
      retryCount: 2
    },
    {
      fallbackModelSelectors: ["Media Provider/grok-imagine-video-backup"],
      modelSelector: "Media Provider/grok-imagine-video",
      name: "video_generate_test",
      operation: "video-generate",
      protocol: "xai_video_generations",
      retryCount: 1
    },
    { modelSelector: "Media Provider/grok-imagine-video", name: "media_job_get_test", operation: "job-get" },
    { modelSelector: "Media Provider/grok-imagine-video", name: "media_job_cancel_test", operation: "job-cancel" }
  ]);
});

test("video fallback models must use the same media protocol as the primary model", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-media-video-protocol-fallback-"));
  const config = mediaConfig("https://media.example");
  config.Providers.push({
    apikey: "openai-video-key",
    baseUrl: "https://openai-video.example/v1",
    capabilities: [
      { baseUrl: "https://openai-video.example/v1", source: "detected", type: "openai_video_generations" }
    ],
    models: ["sora-video"],
    name: "OpenAI Video Provider"
  });
  config.virtualModelProfiles[0].metadata.fusionMedia.videoFallbackModelSelectors = ["OpenAI Video Provider/sora-video"];
  config.virtualModelProfiles[0].metadata.fusionMedia.videoRetryCount = 1;
  const service = new MediaService(root);
  service.start(config, "http://127.0.0.1:3456");
  t.after(async () => {
    await service.stop();
    rmSync(root, { force: true, recursive: true });
  });

  const videoBinding = service.toolBindings().find((binding) => binding.name === "video_generate_test");
  assert.equal(videoBinding?.protocol, "xai_video_generations");
  assert.equal(videoBinding?.retryCount, 1);
  assert.equal(videoBinding?.fallbackModelSelectors, undefined);
  assert.throws(
    () => service.videoStart(
      { duration: 6, prompt: "Animate the product", resolution: "480p" },
      {
        fallbackModelSelectors: ["OpenAI Video Provider/sora-video"],
        modelSelector: "Media Provider/grok-imagine-video",
        retryCount: 1
      }
    ),
    /Configure video fallback models with the same media protocol/
  );
});

test("media artifact downloads reject private-network URLs from public providers", async () => {
  const executor = new GatewayMediaExecutor({
    model: "image-model",
    protocol: "openai_image_generations",
    providerBaseUrl: "https://8.8.8.8/v1",
    providerName: "Public Media Provider",
    providerSelector: "public-media::openai_image_generations"
  }, { baseUrl: "http://127.0.0.1:3457" });

  await assert.rejects(
    executor.download({ remoteUrl: "http://127.0.0.1/private.png" }, new AbortController().signal),
    /private or non-public address/
  );

  const localExecutor = new GatewayMediaExecutor({
    model: "image-model",
    protocol: "openai_image_generations",
    providerBaseUrl: "http://127.0.0.1:3000/v1",
    providerName: "Local Media Provider",
    providerSelector: "local-media::openai_image_generations"
  }, { baseUrl: "http://127.0.0.1:3457" });
  await assert.rejects(
    localExecutor.download({ remoteUrl: "http://127.0.0.1:3001/private.png" }, new AbortController().signal),
    /outside the configured provider origin/
  );
});

test("media gateway errors expose the concrete failed provider attempt", async (t) => {
  const server = createServer(async (_request, response) => {
    response.writeHead(400, { "content-type": "application/json" });
    response.end(JSON.stringify({
      error: {
        attempts: [{
          message: "xAI video duration \"6\" cannot be represented by OpenAI, which supports 4, 8, or 12 seconds.",
          provider: "openai",
          provider_name: "grok-cli-api::openai_video_generations",
          stage: "upstream_request_build",
          status: 400
        }],
        message: "All target providers failed."
      }
    }));
  });
  if (!await listenOrSkip(t, server)) return;
  await waitForTcpListener(server);
  t.after(() => server.close());

  const executor = new GatewayMediaExecutor({
    model: "grok-imagine-video",
    protocol: "xai_video_generations",
    providerBaseUrl: "https://api.x.ai/v1",
    providerName: "Grok CLI API",
    providerSelector: "grok-cli-api::xai_video_generations"
  }, { baseUrl: baseUrl(server) });
  await assert.rejects(
    executor.videoGenerate({ duration: 6, images: [], prompt: "Animate", resolution: "480p" }, {
      job: { id: "media-error-test" },
      onRemoteRequestId() {},
      signal: new AbortController().signal
    }),
    (error) => {
      assert.equal(error.code, "gateway_http_400");
      assert.match(error.message, /xAI video duration "6" cannot be represented by OpenAI/);
      assert.match(error.message, /upstream_request_build/);
      assert.doesNotMatch(error.message, /All target providers failed/);
      return true;
    }
  );
});

test("media gateway sanitizes target model header while preserving unicode body model", async (t) => {
  const rawModel = "「中文模型」image-model";
  let requestBody;
  let targetModelHeader;
  const server = createServer(async (request, response) => {
    if (request.method === "POST" && request.url === "/v1/images/generations") {
      targetModelHeader = request.headers["x-target-model"];
      requestBody = JSON.parse((await consume(request)).toString("utf8"));
      json(response, { data: [{ url: "https://media.example/artifact.png" }] });
      return;
    }
    response.writeHead(404).end();
  });
  if (!await listenOrSkip(t, server)) return;
  await waitForTcpListener(server);
  t.after(() => server.close());

  const executor = new GatewayMediaExecutor({
    model: rawModel,
    protocol: "openai_image_generations",
    providerBaseUrl: "https://media.example/v1",
    providerName: "Unicode Media Provider",
    providerSelector: "unicode-media::openai_image_generations"
  }, { baseUrl: baseUrl(server) });

  await executor.imageGenerate({ prompt: "A blue cup" }, {
    job: { id: "unicode-model-header-test" },
    onRemoteRequestId() {},
    signal: new AbortController().signal
  });

  assert.equal(targetModelHeader, "image-model");
  assert.equal(requestBody.model, rawModel);
});

test("implicit media input roots reject the filesystem root and home directory", () => {
  const home = path.resolve(os.homedir());
  assert.equal(mediaServiceForTest.isSafeImplicitWorkingDirectory(path.parse(home).root, home), false);
  assert.equal(mediaServiceForTest.isSafeImplicitWorkingDirectory(home, home), false);
  assert.equal(mediaServiceForTest.isSafeImplicitWorkingDirectory(path.join(home, "workspace", "project"), home), true);
});

test("OpenAI video bindings expose the exact cross-protocol parameter subset", () => {
  const tool = mediaMcpToolDefinition({
    modelSelector: "OpenAI/sora",
    name: "video_generate_openai",
    operation: "video-generate",
    protocol: "openai_video_generations"
  });

  assert.deepEqual(tool.inputSchema.properties.duration.enum, [4, 8, 12]);
  assert.deepEqual(tool.inputSchema.properties.aspect_ratio.enum, ["16:9", "9:16"]);
  assert.deepEqual(tool.inputSchema.properties.resolution.enum, ["720p"]);
  assert.deepEqual(tool.inputSchema.required, ["prompt", "duration", "aspect_ratio", "resolution"]);
});

test("an imported Grok Agent supplies OAuth-backed Grok API media models without an API key", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-grok-agent-media-"));
  const config = createDefaultAppConfig();
  config.mediaTools.enabled = true;
  config.Providers = [normalizeGrokProviderMediaCapabilities({
    apiKey: "miwu-local-agent-login",
    baseUrl: "https://cli-chat-proxy.grok.com/v1",
    models: ["grok-4.5"],
    name: "Imported Grok"
  })];
  config.virtualModelProfiles = [{
    baseModel: { fixedModel: "Imported Grok/grok-4.5", mode: "fixed" },
    displayName: "Legacy Grok Media",
    enabled: true,
    id: "legacy-grok-media",
    key: "legacy-grok-media",
    match: { exactAliases: ["legacy-grok-media"], prefixes: [], suffixes: [] },
    metadata: {
      fusionMedia: {
        imageGenerateToolName: "image_generate_imported",
        imageModelSelector: "grok-cli",
        videoModelSelector: "grok-cli",
        videoStartToolName: "video_generate_imported"
      }
    },
    tools: []
  }];
  const service = new MediaService(root);
  service.start(config, "http://127.0.0.1:3456");
  t.after(async () => {
    await service.stop();
    rmSync(root, { force: true, recursive: true });
  });

  assert.deepEqual(service.toolBindings(), [
    { modelSelector: "Imported Grok/grok-imagine-image-quality", name: "image_generate_imported", operation: "image-generate" },
    { modelSelector: "Imported Grok/grok-imagine-video", name: "video_generate_imported", operation: "video-generate", protocol: "xai_video_generations" }
  ]);
  const target = resolveProviderMediaTarget(config, "Imported Grok/grok-imagine-image-quality", "image-generate");
  assert.equal(target.model, "grok-imagine-image-quality");
  assert.equal(target.providerName, "Imported Grok");
  assert.match(target.providerSelector, /::openai_image_generations$/);
});

test("provider image jobs use the internal media gateway, persist artifacts, and remain idempotent", async (t) => {
  const requests = [];
  let imageGenerateBody;
  let imageEditBody;
  let service;
  const server = createServer(async (request, response) => {
    requests.push({
      coreAuth: request.headers["x-miwu-core-auth"],
      method: request.method,
      targetProvider: request.headers["x-target-provider"],
      url: request.url
    });
    if (request.method === "POST" && request.url === "/v1/images/generations") {
      imageGenerateBody = JSON.parse((await consume(request)).toString("utf8"));
      json(response, { data: [{ url: `${baseUrl(server)}/artifact.png` }], usage: { cost_in_usd_ticks: 200000000 } });
      return;
    }
    if (request.method === "POST" && request.url === "/v1/images/edits") {
      imageEditBody = JSON.parse((await consume(request)).toString("utf8"));
      json(response, { data: [{ url: `${baseUrl(server)}/artifact.png` }], usage: { cost_in_usd_ticks: 300000000 } });
      return;
    }
    if (request.method === "GET" && request.url === "/artifact.png") {
      response.writeHead(200, { "content-length": png.length, "content-type": "image/png" });
      response.end(png);
      return;
    }
    if (request.url === "/mcp") {
      await handleMediaToolsMcpRequest(request, response, service);
      return;
    }
    const requestUrl = new URL(request.url, baseUrl(server));
    if (requestUrl.pathname.startsWith(MEDIA_ARTIFACT_PATH_PREFIX)) {
      handleMediaArtifactRequest(request, response, requestUrl, service);
      return;
    }
    response.writeHead(404).end();
  });
  if (!await listenOrSkip(t, server)) return;
  await waitForTcpListener(server);
  t.after(() => server.close());

  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-grok-media-image-"));
  service = new MediaService(root);
  t.after(async () => {
    await service.stop();
    rmSync(root, { force: true, recursive: true });
  });
  const config = mediaConfig(baseUrl(server));
  service.start(config, baseUrl(server), {
    authHeader: "x-miwu-core-auth",
    authToken: "core-test-token",
    baseUrl: baseUrl(server)
  });

  const listResponse = await fetch(`${baseUrl(server)}/mcp`, {
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "tools/list" }),
    headers: { "content-type": "application/json" },
    method: "POST"
  });
  const listPayload = await listResponse.json();
  assert.deepEqual(listPayload.result.tools.map((tool) => tool.name), [
    "image_generate_test",
    "image_edit_test",
    "video_generate_test",
    "media_job_get_test",
    "media_job_cancel_test"
  ]);
  const videoTool = listPayload.result.tools.find((tool) => tool.name === "video_generate_test");
  assert.equal(videoTool.inputSchema.properties.duration.type, "integer");
  assert.equal(videoTool.inputSchema.properties.duration.minimum, 1);
  assert.equal(videoTool.inputSchema.properties.duration.maximum, 15);
  assert.deepEqual(videoTool.inputSchema.properties.aspect_ratio.enum, ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"]);
  assert.deepEqual(videoTool.inputSchema.properties.resolution.enum, ["480p", "720p"]);
  assert.deepEqual(videoTool.inputSchema.required, ["prompt"]);

  const callResponse = await fetch(`${baseUrl(server)}/mcp`, {
    body: JSON.stringify({
      id: 2,
      jsonrpc: "2.0",
      method: "tools/call",
      params: { arguments: { idempotency_key: "same-paid-request", prompt: "A blue cup" }, name: "image_generate_test" }
    }),
    headers: { "content-type": "application/json" },
    method: "POST"
  });
  const callPayload = await callResponse.json();
  const first = JSON.parse(callPayload.result.content[0].text);
  const second = await service.imageGenerate({ idempotency_key: "same-paid-request", prompt: "A blue cup" }, "Media Provider/grok-imagine-image-quality");
  assert.equal(first.status, "succeeded");
  assert.equal(second.id, first.id);
  assert.equal(first.artifact.mimeType, "image/png");
  assert.equal(first.usage.costUsdTicks, 200000000);
  assert.equal(requests.filter((item) => item.url === "/v1/images/generations").length, 1);
  assert.equal(requests.find((item) => item.url === "/v1/images/generations").coreAuth, "core-test-token");
  assert.match(requests.find((item) => item.url === "/v1/images/generations").targetProvider, /::openai_image_generations::cred:/);
  assert.equal(imageGenerateBody.provider_option, undefined);
  assert.equal(imageGenerateBody.model, "grok-imagine-image-quality");

  const referenceOne = path.join(root, "reference-one.png");
  const referenceTwo = path.join(root, "reference-two.png");
  writeFileSync(referenceOne, png);
  writeFileSync(referenceTwo, png);
  const edited = await service.imageEdit({ images: [referenceOne, referenceTwo], prompt: "Combine both references" }, "Media Provider/grok-imagine-image-quality");
  assert.equal(edited.status, "succeeded");
  assert.equal(edited.usage.costUsdTicks, 300000000);
  assert.equal(imageEditBody.image, undefined);
  assert.equal(imageEditBody.images.length, 2);
  assert.ok(imageEditBody.images.every((image) => image.type === "image_url" && image.url.startsWith("data:image/png;base64,")));

  const artifactUrl = new URL(first.artifact.url);
  const resolved = service.resolveArtifact(first.artifact.id, artifactUrl.searchParams.get("token"));
  assert.equal(resolved.state, "ok");
  assert.ok(existsSync(resolved.artifact.localPath));
  assert.deepEqual(readFileSync(resolved.artifact.localPath), png);
  const rangeResponse = await fetch(first.artifact.url, { headers: { range: "bytes=0-7" } });
  assert.equal(rangeResponse.status, 206);
  assert.equal(rangeResponse.headers.get("content-range"), `bytes 0-7/${png.length}`);
  assert.equal(
    rangeResponse.headers.get("content-security-policy"),
    "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'"
  );
  assert.deepEqual(Buffer.from(await rangeResponse.arrayBuffer()), png.subarray(0, 8));

  const reloaded = new MediaService(root);
  assert.equal(reloaded.getJob(first.id).status, "succeeded");
});

test("provider media jobs retry and fall back between configured generation models", async (t) => {
  const imageModels = [];
  const videoModels = [];
  let service;
  const server = createServer(async (request, response) => {
    if (request.method === "POST" && request.url === "/v1/images/generations") {
      const body = JSON.parse((await consume(request)).toString("utf8"));
      imageModels.push(body.model);
      if (body.model === "grok-imagine-image-quality") {
        response.writeHead(503, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { message: "primary image unavailable" } }));
        return;
      }
      json(response, { data: [{ url: `${baseUrl(server)}/artifact.png` }], usage: { cost_in_usd_ticks: 210000000 } });
      return;
    }
    if (request.method === "POST" && request.url === "/v1/videos/generations") {
      const body = JSON.parse((await consume(request)).toString("utf8"));
      videoModels.push(body.model);
      if (body.model === "grok-imagine-video") {
        response.writeHead(503, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { message: "primary video unavailable" } }));
        return;
      }
      json(response, { request_id: "video-backup-request" });
      return;
    }
    if (request.method === "GET" && request.url === "/v1/videos/video-backup-request") {
      json(response, { status: "done", usage: { cost_in_usd_ticks: 510000000 }, video: { url: `${baseUrl(server)}/artifact.mp4` } });
      return;
    }
    if (request.method === "GET" && request.url === "/artifact.png") {
      response.writeHead(200, { "content-length": png.length, "content-type": "image/png" });
      response.end(png);
      return;
    }
    if (request.method === "GET" && request.url === "/artifact.mp4") {
      response.writeHead(200, { "content-length": mp4.length, "content-type": "video/mp4" });
      response.end(mp4);
      return;
    }
    if (request.url === "/mcp") {
      await handleMediaToolsMcpRequest(request, response, service);
      return;
    }
    response.writeHead(404).end();
  });
  if (!await listenOrSkip(t, server)) return;
  await waitForTcpListener(server);
  t.after(() => server.close());

  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-grok-media-fallback-"));
  service = new MediaService(root);
  t.after(async () => {
    await service.stop();
    rmSync(root, { force: true, recursive: true });
  });
  const config = mediaConfig(baseUrl(server));
  config.Providers[0].models.push("grok-imagine-image-backup", "grok-imagine-video-backup");
  config.virtualModelProfiles[0].metadata.fusionMedia.imageFallbackModelSelectors = ["Media Provider/grok-imagine-image-backup"];
  config.virtualModelProfiles[0].metadata.fusionMedia.imageRetryCount = 1;
  config.virtualModelProfiles[0].metadata.fusionMedia.videoFallbackModelSelectors = ["Media Provider/grok-imagine-video-backup"];
  config.virtualModelProfiles[0].metadata.fusionMedia.videoRetryCount = 1;
  service.start(config, baseUrl(server), { baseUrl: baseUrl(server) });

  const imageResponse = await fetch(`${baseUrl(server)}/mcp`, {
    body: JSON.stringify({
      id: 1,
      jsonrpc: "2.0",
      method: "tools/call",
      params: { arguments: { prompt: "A fallback cup" }, name: "image_generate_test" }
    }),
    headers: { "content-type": "application/json" },
    method: "POST"
  });
  const imagePayload = await imageResponse.json();
  const imageJob = JSON.parse(imagePayload.result.content[0].text);
  assert.equal(imageJob.status, "succeeded");
  assert.equal(imageJob.modelSelector, "Media Provider/grok-imagine-image-backup");
  assert.equal(imageJob.usage.costUsdTicks, 210000000);

  const videoResponse = await fetch(`${baseUrl(server)}/mcp`, {
    body: JSON.stringify({
      id: 2,
      jsonrpc: "2.0",
      method: "tools/call",
      params: { arguments: { duration: 6, prompt: "Animate the fallback product", resolution: "480p" }, name: "video_generate_test" }
    }),
    headers: { "content-type": "application/json" },
    method: "POST"
  });
  const videoPayload = await videoResponse.json();
  const startedVideoJob = JSON.parse(videoPayload.result.content[0].text);
  const completedVideoJob = await waitForJob(service, startedVideoJob.id);
  assert.equal(completedVideoJob.status, "succeeded");
  assert.equal(completedVideoJob.modelSelector, "Media Provider/grok-imagine-video-backup");
  assert.equal(completedVideoJob.remoteRequestId, "video-backup-request");
  assert.equal(completedVideoJob.usage.costUsdTicks, 510000000);
  assert.deepEqual(imageModels, [
    "grok-imagine-image-quality",
    "grok-imagine-image-quality",
    "grok-imagine-image-backup"
  ]);
  assert.deepEqual(videoModels, [
    "grok-imagine-video",
    "grok-imagine-video",
    "grok-imagine-video-backup"
  ]);
});

test("provider video jobs return immediately and finish through asynchronous polling", async (t) => {
  let expectedReferenceCount = 0;
  const server = createServer(async (request, response) => {
    if (request.method === "POST" && request.url === "/v1/videos/generations") {
      const body = JSON.parse((await consume(request)).toString("utf8"));
      assert.equal(body.prompt, "Animate the product");
      assert.equal(body.image, undefined);
      assert.equal(body.reference_images.length, expectedReferenceCount);
      json(response, { request_id: "video-request-1" });
      return;
    }
    if (request.method === "GET" && request.url === "/v1/videos/video-request-1") {
      assert.equal(request.headers["x-target-model"], "grok-imagine-video");
      json(response, { status: "done", usage: { cost_in_usd_ticks: 500000000 }, video: { url: `${baseUrl(server)}/artifact.mp4` } });
      return;
    }
    if (request.method === "GET" && request.url === "/artifact.mp4") {
      response.writeHead(200, { "content-length": mp4.length, "content-type": "video/mp4" });
      response.end(mp4);
      return;
    }
    response.writeHead(404).end();
  });
  if (!await listenOrSkip(t, server)) return;
  await waitForTcpListener(server);
  t.after(() => server.close());

  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-grok-media-video-"));
  const service = new MediaService(root);
  t.after(async () => {
    await service.stop();
    rmSync(root, { force: true, recursive: true });
  });
  service.start(mediaConfig(baseUrl(server)), "http://127.0.0.1:3456", { baseUrl: baseUrl(server) });

  const references = Array.from({ length: 7 }, (_, index) => {
    const file = path.join(root, `reference-${index}.png`);
    writeFileSync(file, png);
    return file;
  });
  expectedReferenceCount = references.length;
  const started = service.videoStart({ duration: 6, images: references, prompt: "Animate the product", resolution: "480p" }, "Media Provider/grok-imagine-video");
  assert.ok(started.status === "queued" || started.status === "running");
  const completed = await waitForJob(service, started.id);
  assert.equal(completed.status, "succeeded");
  assert.equal(completed.remoteRequestId, "video-request-1");
  assert.equal(completed.artifact.mimeType, "video/mp4");
  assert.equal(completed.usage.costUsdTicks, 500000000);
  assert.deepEqual(readFileSync(completed.artifact.localPath), mp4);
});

function mediaConfig(baseUrlValue) {
  const config = createDefaultAppConfig();
  config.mediaTools = {
    ...config.mediaTools,
    artifactTtlHours: 1,
    enabled: true,
    jobTimeoutMs: 10000
  };
  config.Providers = [{
    apikey: "legacy-provider-key",
    baseUrl: `${baseUrlValue}/v1`,
    credentials: [
      { apiKey: "provider-secondary-key", enabled: true, priority: 2 },
      { api_key: "provider-primary-key", enabled: true, priority: 1 }
    ],
    extraBody: { provider_option: "enabled" },
    extraHeaders: { "x-provider-option": "enabled" },
    capabilities: [
      { baseUrl: `${baseUrlValue}/v1`, source: "detected", type: "openai_chat_completions" },
      { baseUrl: `${baseUrlValue}/v1`, source: "detected", type: "openai_image_generations" },
      { baseUrl: `${baseUrlValue}/v1`, source: "detected", type: "xai_video_generations" }
    ],
    models: ["grok-imagine-image-quality", "grok-imagine-video"],
    name: "Media Provider"
  }];
  config.virtualModelProfiles = [{
    baseModel: { fixedModel: "Media Provider/grok-imagine-image-quality", mode: "fixed" },
    displayName: "Media Test",
    enabled: true,
    execution: { clientToolsPolicy: "allow", maxToolCalls: 5, maxTurns: 6, mode: "tool_loop", streamMode: "optimistic" },
    id: "test",
    key: "test",
    match: { exactAliases: ["media-test"], prefixes: [], suffixes: [] },
    materialization: { enabled: true, includeInGatewayModels: true },
    metadata: {
      fusionMedia: {
        imageEditToolName: "image_edit_test",
        imageGenerateToolName: "image_generate_test",
        imageModelSelector: "Media Provider/grok-imagine-image-quality",
        jobCancelToolName: "media_job_cancel_test",
        jobGetToolName: "media_job_get_test",
        videoModelSelector: "Media Provider/grok-imagine-video",
        videoStartToolName: "video_generate_test"
      }
    },
    tools: ["image_generate_test", "image_edit_test", "video_generate_test", "media_job_get_test", "media_job_cancel_test"].map((name) => ({ name, visibility: "client" }))
  }];
  return config;
}

async function waitForJob(service, id) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const job = service.getJob(id);
    if (job.status === "succeeded" || job.status === "failed" || job.status === "canceled") return job;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Timed out waiting for media job");
}

function baseUrl(server) {
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}

async function listenOrSkip(t, server) {
  try {
    await listen(server);
    return true;
  } catch (error) {
    if (error?.code === "EPERM" || error?.code === "EACCES") {
      t.skip(`Local HTTP listen is unavailable: ${error.message}`);
      return false;
    }
    throw error;
  }
}

function consume(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    request.once("error", reject);
    request.once("end", () => resolve(Buffer.concat(chunks)));
  });
}

function json(response, body) {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}
