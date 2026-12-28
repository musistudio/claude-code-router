import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import {
  BROWSER_AUTOMATION_HANDOFF_TIMEOUT_MS,
  BROWSER_AUTOMATION_MCP_PATH,
  BROWSER_AUTOMATION_MCP_SERVER_NAME,
  browserAutomationMcpEnabled,
  browserAutomationServers
} from "@miwu/core/mcp/browser-automation-config.ts";
import {
  toolHubClaudeCodeMcpConfig,
  bundledToolHubMcpEntryPathCandidates,
  toolHubMcpRuntimeConfig
} from "@miwu/core/mcp/toolhub-config.ts";
import { MEDIA_TOOLS_MCP_PATH, mediaToolsMcpServer } from "@miwu/core/mcp/grok-media-config.ts";
import { GROK_MEDIA_FUSION_TOOL_NAMES, MEDIA_TOOLS_MCP_SERVER_NAME } from "@miwu/core/contracts/app.ts";
import { fusionFallbackToolDefinitions, fusionToolNamesBackedByMcpServers } from "@miwu/core/mcp/fusion-config.ts";
import { compileCoreGatewayConfig } from "@miwu/core/gateway/core-runtime/config-compiler.ts";

test("ToolHub runtime candidates include the clean Core test build", () => {
  assert.ok(bundledToolHubMcpEntryPathCandidates().includes(
    path.join(process.cwd(), ".test-dist", "core", "runtime", "toolhub-mcp.js")
  ));
});

test("Media tools are a Fusion MCP backend independent from ToolHub", () => {
  const config = createDefaultAppConfig();
  config.gateway.host = "0.0.0.0";
  config.mediaTools.enabled = true;
  config.mediaTools.jobTimeoutMs = 600000;
  config.Providers = [{ apiKey: "miwu-local-agent-login", baseUrl: "https://cli-chat-proxy.grok.com/v1", models: ["grok-4.5"], name: "Grok Agent" }];
  config.virtualModelProfiles = [{
    enabled: true,
    metadata: {
      fusionMedia: {
        imageEditToolName: "image_edit_profile_one",
        imageGenerateToolName: "image_generate_profile_one",
        imageModelSelector: "grok-cli",
        jobCancelToolName: "media_job_cancel_profile_one",
        jobGetToolName: "media_job_get_profile_one",
        videoModelSelector: "grok-cli",
        videoStartToolName: "video_generate_profile_one"
      }
    },
    tools: []
  }];

  const media = mediaToolsMcpServer(config, { apiKey: "miwu-profile-test" });
  assert.ok(media);
  assert.equal(media.transport, "stdio");
  assert.equal(media.command, process.execPath);
  assert.ok(media.args[0].endsWith("media-tools-proxy-mcp.js"));
  assert.equal(media.env.MIWU_MEDIA_MCP_API_KEY, "miwu-profile-test");
  assert.equal(media.env.MIWU_MEDIA_MCP_URL, `http://127.0.0.1:${config.gateway.port}${MEDIA_TOOLS_MCP_PATH}`);
  assert.deepEqual(JSON.parse(media.env.MIWU_MEDIA_MCP_TOOLS_JSON).map((tool) => tool.name), [
    "image_generate_profile_one",
    "image_edit_profile_one",
    "video_generate_profile_one",
    "media_job_get_profile_one",
    "media_job_cancel_profile_one"
  ]);
  assert.equal(media.requestTimeoutMs, 630000);
  assert.deepEqual(
    [...fusionToolNamesBackedByMcpServers([media])].filter((name) => name.startsWith("grok_media_")),
    [...GROK_MEDIA_FUSION_TOOL_NAMES]
  );
  assert.deepEqual(fusionFallbackToolDefinitions([{
    enabled: true,
    tools: [{ name: "image_generate_profile_one", visibility: "client" }]
  }], fusionToolNamesBackedByMcpServers([media])), []);
});

test("ToolHub does not absorb Fusion media tools", () => {
  const config = createDefaultAppConfig();
  config.toolHub.enabled = true;
  config.mediaTools.enabled = true;

  assert.equal(toolHubMcpRuntimeConfig(config), undefined);
});

test("Core Gateway registers media tools directly for Fusion models", async () => {
  const config = createDefaultAppConfig();
  config.mediaTools.enabled = true;
  config.toolHub.enabled = true;

  const compiled = await compileCoreGatewayConfig(config, "raw-trace-token", "billing-token", "core-token");
  const servers = compiled.agent.mcpServers;
  const media = servers.find((server) => server.name === MEDIA_TOOLS_MCP_SERVER_NAME);
  assert.ok(media);
  assert.equal(media.transport, "stdio");
  assert.ok(media.args[0].endsWith("media-tools-proxy-mcp.js"));
  assert.equal(servers.some((server) => server.name === "miwu-toolhub"), false);
});

test("Core Gateway compiles one profile for each configured Fusion media model", async () => {
  const config = createDefaultAppConfig();
  config.mediaTools.enabled = true;
  config.Providers = [
    { models: ["base-model"], name: "Provider" },
    { apiKey: "miwu-local-agent-login", baseUrl: "https://cli-chat-proxy.grok.com/v1", models: ["grok-4.5"], name: "Grok Agent" }
  ];
  config.virtualModelProfiles = [{
    baseModel: { fixedModel: "Provider/base-model", mode: "fixed" },
    displayName: "Media Test",
    enabled: true,
    execution: { clientToolsPolicy: "allow", maxToolCalls: 5, maxTurns: 6, mode: "tool_loop", streamMode: "buffered" },
    id: "media-test",
    key: "media-test",
    match: { exactAliases: ["media-test"], prefixes: [], suffixes: [] },
    materialization: { enabled: true, includeInGatewayModels: true },
    metadata: {
      fusionMedia: {
        imageGenerateToolName: "image_generate_media_test",
        imageModelSelector: "grok-cli"
      }
    },
    tools: [{ name: "image_generate_media_test", visibility: "internal" }]
  }];

  const compiled = await compileCoreGatewayConfig(config, "raw-trace-token", "billing-token", "core-token");
  const mediaProfiles = compiled.virtualModelProfiles.filter((profile) => profile.metadata?.fusionMedia);

  assert.equal(mediaProfiles.length, 1);
  assert.equal(mediaProfiles[0].key, "media-test");
  assert.equal(mediaProfiles[0].tools[0].name, "image_generate_media_test");
  assert.equal(mediaProfiles[0].materialization.enabled, true);
  assert.equal(mediaProfiles[0].execution.maxToolCalls, Number.MAX_SAFE_INTEGER);
  assert.equal(mediaProfiles[0].execution.maxTurns, Number.MAX_SAFE_INTEGER);
});

test("browser automation is a direct, authenticated backend independent of discovery", () => {
  const config = createDefaultAppConfig();
  config.gateway.host = "0.0.0.0";
  config.toolHub.browserAutomation = true;
  for (const enabled of [false, true]) {
    config.toolHub.enabled = enabled;
    assert.equal(browserAutomationMcpEnabled(config), true);
    assert.equal(toolHubMcpRuntimeConfig(config), undefined);
    const [browser] = browserAutomationServers(config);
    assert.equal(browser.requestTimeoutMs, BROWSER_AUTOMATION_HANDOFF_TIMEOUT_MS);
    const { mcpServers } = toolHubClaudeCodeMcpConfig(config, { resolver: { apiKey: "profile-token" } });
    assert.deepEqual(mcpServers, {
      [BROWSER_AUTOMATION_MCP_SERVER_NAME]: {
        type: "http", headers: { Authorization: "Bearer profile-token" },
        url: "http://127.0.0.1:" + config.gateway.port + BROWSER_AUTOMATION_MCP_PATH
      }
    });
  }
});

test("managed Agents mix direct and deferred servers while Fusion keeps actual backends", async () => {
  const config = createDefaultAppConfig();
  const stdio = { command: "node", args: ["example.js"], env: { A: "b" }, transport: "stdio" };
  config.agent.mcpServers = [
    { ...stdio, name: "fast", mode: "direct" },
    { ...stdio, name: "rare", mode: "deferred" },
    { ...stdio, name: "private", mode: "fusion" }
  ];
  config.toolHub.mcpServers = [{ ...stdio, name: "FAST" }, { ...stdio, name: "legacy" }];
  assert.deepEqual(Object.keys(toolHubClaudeCodeMcpConfig(config).mcpServers), ["fast"]);
  config.toolHub.enabled = true;
  const auto = toolHubClaudeCodeMcpConfig(config).mcpServers;
  assert.deepEqual(Object.keys(auto), ["fast", "rare", "miwu-toolhub"]);
  assert.deepEqual(JSON.parse(auto["miwu-toolhub"].env.TOOLHUB_MCP_SERVERS_JSON).map(s => s.name), ["legacy"]);
  for (const mode of ["native", "gateway"]) {
    config.toolHub.searchMode = mode;
    assert.deepEqual(Object.keys(toolHubClaudeCodeMcpConfig(config).mcpServers), ["fast", "rare", "legacy"]);
  }
  config.toolHub.searchMode = "mcp";
  const { mcpServers } = toolHubClaudeCodeMcpConfig(config);
  assert.deepEqual(Object.keys(mcpServers), ["fast", "miwu-toolhub"]);
  assert.deepEqual(mcpServers.fast, { command: stdio.command, args: stdio.args, env: stdio.env });
  const backends = JSON.parse(mcpServers["miwu-toolhub"].env.TOOLHUB_MCP_SERVERS_JSON);
  assert.deepEqual(backends.map(server => server.name), ["rare", "legacy"]);
  const compiled = await compileCoreGatewayConfig(config, "trace", "billing", "core");
  assert.deepEqual(compiled.agent.mcpServers.map(server => server.name), ["fast", "rare", "private", "legacy"]);
});

test("ToolHub runtime skips built-in browser automation until enabled", () => {
  const config = createDefaultAppConfig();
  config.toolHub = {
    ...config.toolHub,
    browserAutomation: false,
    enabled: true
  };

  assert.equal(browserAutomationMcpEnabled(config), false);
  assert.equal(toolHubMcpRuntimeConfig(config), undefined);
});

test("remote MCP grants do not follow a server to a changed endpoint", async () => {
  const { retainHostedMcpAccess } = await import("@miwu/core/contracts/mcp.ts");
  const server = { name: "lab", transport: "streamable-http", url: "https://example.test/mcp" };
  const config = { agent: { mcpServers: [server] }, toolHub: { serverTools: { remoteMcpServers: ["lab"] } } };
  const grants = servers => retainHostedMcpAccess(config, servers).remoteMcpServers;
  assert.deepEqual(grants([server]), ["lab"]);
  assert.deepEqual(grants([]), []);
  assert.deepEqual(grants([{ ...server, url: server.url + "/new" }]), []);
  assert.deepEqual(grants([{ ...server, transport: "sse" }]), []);
});
