import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import path from "node:path";
import test from "node:test";

test("ToolHub MCP runtime source keeps a shebang for direct MCP Inspector execution", () => {
  const source = readFileSync(path.join(process.cwd(), "packages", "core", "src", "mcp", "toolhub-mcp.ts"), "utf8");
  assert.equal(source.startsWith("#!/usr/bin/env node\n"), true);
});

test("built ToolHub MCP runtime accepts newline JSON stdio used by MCP Inspector", async (t) => {
  const runtime = toolHubRuntimePath();
  if (!existsSync(runtime)) {
    t.skip("ToolHub MCP runtime has not been built.");
    return;
  }

  const child = spawn(process.execPath, [runtime], {
    env: {
      ...process.env,
      TOOLHUB_MCP_SERVERS_JSON: "[]"
    },
    stdio: ["pipe", "pipe", "pipe"]
  });
  const stderr = [];
  let stdout = "";

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Timed out waiting for ToolHub MCP newline response. stderr: ${stderr.join("")}`));
    }, 8000);

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.stderr.on("data", (chunk) => stderr.push(chunk.toString("utf8")));
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
      let newline = stdout.indexOf("\n");
      while (newline >= 0) {
        const line = stdout.slice(0, newline).trim();
        stdout = stdout.slice(newline + 1);
        if (line) {
          const message = JSON.parse(line);
          if (message.id === 2) {
            clearTimeout(timer);
            const toolNames = message.result.tools.map((tool) => tool.name);
            assert.deepEqual(toolNames, ["tool_hub.resolve", "tool_hub.invoke"]);
            const resolveTool = message.result.tools.find((tool) => tool.name === "tool_hub.resolve");
            assert.match(resolveTool.description, /MUST be called before answering/);
            assert.match(resolveTool.description, /external services.*business APIs.*orders.*coupons.*stores.*accounts/);
            assert.match(resolveTool.description, /executionPlanJs/);
            child.kill();
            resolve();
            return;
          }
        }
        newline = stdout.indexOf("\n");
      }
    });

    writeJsonLine(child, {
      id: 1,
      jsonrpc: "2.0",
      method: "initialize",
      params: {
        capabilities: {},
        clientInfo: { name: "inspector-like-test", version: "1.0.0" },
        protocolVersion: "2024-11-05"
      }
    });
    writeJsonLine(child, {
      id: 2,
      jsonrpc: "2.0",
      method: "tools/list",
      params: {}
    });
  });
});

test("built ToolHub MCP runtime waits for local CCR resolver readiness", async (t) => {
  const runtime = toolHubRuntimePath();
  if (!existsSync(runtime)) {
    t.skip("ToolHub MCP runtime has not been built.");
    return;
  }

  const backend = createMcpHttpServer();
  try {
    await listen(backend);
  } catch (error) {
    backend.close();
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  const backendPort = backend.address().port;
  t.after(() => backend.close());

  const reserved = createServer();
  try {
    await listen(reserved);
  } catch (error) {
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  const resolverPort = reserved.address().port;
  await closeServer(reserved);

  const resolver = createDelayedResolverServer();
  const startResolverTimer = setTimeout(() => {
    resolver.listen(resolverPort, "127.0.0.1");
  }, 600);
  t.after(() => {
    clearTimeout(startResolverTimer);
    resolver.close();
  });

  const child = spawn(process.execPath, [runtime], {
    env: {
      ...process.env,
      TOOLHUB_MCP_SERVERS_JSON: JSON.stringify([
        {
          name: "mcd-mcp",
          transport: "streamable-http",
          url: `http://127.0.0.1:${backendPort}/mcp`
        }
      ]),
      TOOLHUB_OPENAI_API_KEY: "test-key",
      TOOLHUB_OPENAI_BASE_URL: `http://127.0.0.1:${resolverPort}/v1`,
      TOOLHUB_OPENAI_MODEL: "resolver-model",
      TOOLHUB_REQUEST_TIMEOUT_MS: "10000"
    },
    stdio: ["pipe", "pipe", "pipe"]
  });
  t.after(() => child.kill());

  const stderr = [];
  child.stderr.on("data", (chunk) => stderr.push(chunk.toString("utf8")));
  const reader = jsonLineReader(child);
  writeJsonLine(child, {
    id: 1,
    jsonrpc: "2.0",
    method: "initialize",
    params: {
      capabilities: {},
      clientInfo: { name: "resolver-readiness-test", version: "1.0.0" },
      protocolVersion: "2024-11-05"
    }
  });
  await reader.nextMessage(1);
  writeJsonLine(child, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
    params: {}
  });
  writeJsonLine(child, {
    id: 2,
    jsonrpc: "2.0",
    method: "tools/call",
    params: {
      name: "tool_hub.resolve",
      arguments: {
        constraints: { maxTools: 10 },
        task: "我想查询麦当劳这个月有什么优惠活动"
      }
    }
  });
  const response = await reader.nextMessage(2, 12_000).catch((error) => {
    error.message += ` stderr: ${stderr.join("")}`;
    throw error;
  });
  assert.equal(response.error, undefined);
  assert.deepEqual(response.result.selectedToolNames, ["mcp.mcd_mcp.campaign-calendar"]);
  assert.deepEqual(response.result.structuredContent.selectedToolNames, ["mcp.mcd_mcp.campaign-calendar"]);
  assert.match(response.result.executionPlanInstructions, /Promise\.all/);
  assert.match(response.result.executionPlanJs, /await callTool\("mcp\.mcd_mcp\.campaign-calendar"/);
  assert.equal(response.result.workflowSketch, response.result.executionPlanJs);
  assert.match(response.result.structuredContent.executionPlanJs, /mcp\.mcd_mcp\.campaign-calendar/);
  assert.equal(response.result.content[0].type, "text");
  assert.match(response.result.content[0].text, /mcp\.mcd_mcp\.campaign-calendar/);
});

test("built ToolHub MCP runtime expands browser automation bundles with handoff tools", async (t) => {
  const runtime = toolHubRuntimePath();
  if (!existsSync(runtime)) {
    t.skip("ToolHub MCP runtime has not been built.");
    return;
  }

  const backend = createMcpHttpServer({
    serverName: "ccr-browser-automation",
    tools: [
      {
        description: "Open a URL or attach an existing CCR built-in browser tab and create an automation session.",
        inputSchema: { type: "object" },
        name: "browser_session_open"
      },
      {
        description: "Request human intervention for the current browser task.",
        inputSchema: { type: "object" },
        name: "browser_handoff_request"
      },
      {
        description: "Read the current browser human handoff status.",
        inputSchema: { type: "object" },
        name: "browser_handoff_status"
      },
      {
        description: "Wait until the user clicks Done or Hide on the current browser handoff toolbar.",
        inputSchema: { type: "object" },
        name: "browser_handoff_wait"
      }
    ]
  });
  try {
    await listen(backend);
  } catch (error) {
    backend.close();
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  const backendPort = backend.address().port;
  t.after(() => backend.close());

  const resolver = createFixedResolverServer(["mcp.ccr_browser_automation.browser_session_open"]);
  try {
    await listen(resolver);
  } catch (error) {
    resolver.close();
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  const resolverPort = resolver.address().port;
  t.after(() => resolver.close());

  const child = spawn(process.execPath, [runtime], {
    env: {
      ...process.env,
      TOOLHUB_MCP_SERVERS_JSON: JSON.stringify([
        {
          name: "ccr-browser-automation",
          transport: "streamable-http",
          url: `http://127.0.0.1:${backendPort}/mcp`
        }
      ]),
      TOOLHUB_OPENAI_API_KEY: "test-key",
      TOOLHUB_OPENAI_BASE_URL: `http://127.0.0.1:${resolverPort}/v1`,
      TOOLHUB_OPENAI_MODEL: "resolver-model",
      TOOLHUB_REQUEST_TIMEOUT_MS: "10000"
    },
    stdio: ["pipe", "pipe", "pipe"]
  });
  t.after(() => child.kill());

  const stderr = [];
  child.stderr.on("data", (chunk) => stderr.push(chunk.toString("utf8")));
  const reader = jsonLineReader(child);
  writeJsonLine(child, {
    id: 1,
    jsonrpc: "2.0",
    method: "initialize",
    params: {
      capabilities: {},
      clientInfo: { name: "browser-handoff-bundle-test", version: "1.0.0" },
      protocolVersion: "2024-11-05"
    }
  });
  await reader.nextMessage(1);
  writeJsonLine(child, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
    params: {}
  });
  writeJsonLine(child, {
    id: 2,
    jsonrpc: "2.0",
    method: "tools/call",
    params: {
      name: "tool_hub.resolve",
      arguments: {
        constraints: { maxTools: 10 },
        task: "打开 Gmail，如果需要登录就让用户接管"
      }
    }
  });
  const response = await reader.nextMessage(2, 12_000).catch((error) => {
    error.message += ` stderr: ${stderr.join("")}`;
    throw error;
  });
  assert.equal(response.error, undefined);
  assert.deepEqual(response.result.selectedToolNames, [
    "mcp.ccr_browser_automation.browser_session_open",
    "mcp.ccr_browser_automation.browser_handoff_request",
    "mcp.ccr_browser_automation.browser_handoff_status",
    "mcp.ccr_browser_automation.browser_handoff_wait"
  ]);
  assert.match(response.result.tsDefinitions, /browser_handoff_wait/);
});

test("built ToolHub MCP runtime deterministically resolves Chrome login import tools", async (t) => {
  const runtime = toolHubRuntimePath();
  if (!existsSync(runtime)) {
    t.skip("ToolHub MCP runtime has not been built.");
    return;
  }

  const backend = createMcpHttpServer({
    serverName: "ccr-browser-automation",
    tools: [
      {
        description: "Ask the user to confirm importing Chrome cookies and localStorage into CCR's in-app browser.",
        inputSchema: { type: "object" },
        name: "browser_chrome_login_import"
      },
      {
        description: "Read the status of a Chrome login import job.",
        inputSchema: { type: "object" },
        name: "browser_chrome_login_import_status"
      }
    ]
  });
  try {
    await listen(backend);
  } catch (error) {
    backend.close();
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  const backendPort = backend.address().port;
  t.after(() => backend.close());

  const resolver = createFixedResolverServer([]);
  try {
    await listen(resolver);
  } catch (error) {
    resolver.close();
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  const resolverPort = resolver.address().port;
  t.after(() => resolver.close());

  const child = spawn(process.execPath, [runtime], {
    env: {
      ...process.env,
      TOOLHUB_MCP_SERVERS_JSON: JSON.stringify([
        {
          name: "ccr-browser-automation",
          transport: "streamable-http",
          url: `http://127.0.0.1:${backendPort}/mcp`
        }
      ]),
      TOOLHUB_OPENAI_API_KEY: "test-key",
      TOOLHUB_OPENAI_BASE_URL: `http://127.0.0.1:${resolverPort}/v1`,
      TOOLHUB_OPENAI_MODEL: "resolver-model",
      TOOLHUB_REQUEST_TIMEOUT_MS: "10000"
    },
    stdio: ["pipe", "pipe", "pipe"]
  });
  t.after(() => child.kill());

  const stderr = [];
  child.stderr.on("data", (chunk) => stderr.push(chunk.toString("utf8")));
  const reader = jsonLineReader(child);
  writeJsonLine(child, {
    id: 1,
    jsonrpc: "2.0",
    method: "initialize",
    params: {
      capabilities: {},
      clientInfo: { name: "chrome-login-import-test", version: "1.0.0" },
      protocolVersion: "2024-11-05"
    }
  });
  await reader.nextMessage(1);
  writeJsonLine(child, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
    params: {}
  });
  writeJsonLine(child, {
    id: 2,
    jsonrpc: "2.0",
    method: "tools/call",
    params: {
      name: "tool_hub.resolve",
      arguments: {
        constraints: { maxTools: 10 },
        task: "把 Chrome 里 github.com 的登录态导入 CCR in-app browser"
      }
    }
  });
  const response = await reader.nextMessage(2, 12_000).catch((error) => {
    error.message += ` stderr: ${stderr.join("")}`;
    throw error;
  });
  assert.equal(response.error, undefined);
  assert.deepEqual(response.result.selectedToolNames, [
    "mcp.ccr_browser_automation.browser_chrome_login_import",
    "mcp.ccr_browser_automation.browser_chrome_login_import_status"
  ]);
  assert.match(response.result.tsDefinitions, /browser_chrome_login_import/);
});

test("built ToolHub MCP runtime does not add CCR handoff tools for non-CCR browser tools", async (t) => {
  const runtime = toolHubRuntimePath();
  if (!existsSync(runtime)) {
    t.skip("ToolHub MCP runtime has not been built.");
    return;
  }

  const externalBrowser = createMcpHttpServer({
    serverName: "playwright",
    tools: [
      {
        description: "Navigate a browser page in an external automation backend.",
        inputSchema: { type: "object" },
        name: "navigate",
        tags: ["browser"]
      }
    ]
  });
  try {
    await listen(externalBrowser);
  } catch (error) {
    externalBrowser.close();
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  const externalBrowserPort = externalBrowser.address().port;
  t.after(() => externalBrowser.close());

  const ccrBrowser = createMcpHttpServer({
    serverName: "ccr-browser-automation",
    tools: [
      {
        description: "Request human intervention for the current browser task.",
        inputSchema: { type: "object" },
        name: "browser_handoff_request"
      },
      {
        description: "Read the current browser human handoff status.",
        inputSchema: { type: "object" },
        name: "browser_handoff_status"
      },
      {
        description: "Wait until the user clicks Done or Hide on the current browser handoff toolbar.",
        inputSchema: { type: "object" },
        name: "browser_handoff_wait"
      }
    ]
  });
  try {
    await listen(ccrBrowser);
  } catch (error) {
    ccrBrowser.close();
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  const ccrBrowserPort = ccrBrowser.address().port;
  t.after(() => ccrBrowser.close());

  const resolver = createFixedResolverServer(["mcp.playwright.navigate"]);
  try {
    await listen(resolver);
  } catch (error) {
    resolver.close();
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  const resolverPort = resolver.address().port;
  t.after(() => resolver.close());

  const child = spawn(process.execPath, [runtime], {
    env: {
      ...process.env,
      TOOLHUB_MCP_SERVERS_JSON: JSON.stringify([
        {
          name: "playwright",
          transport: "streamable-http",
          url: `http://127.0.0.1:${externalBrowserPort}/mcp`
        },
        {
          name: "ccr-browser-automation",
          transport: "streamable-http",
          url: `http://127.0.0.1:${ccrBrowserPort}/mcp`
        }
      ]),
      TOOLHUB_OPENAI_API_KEY: "test-key",
      TOOLHUB_OPENAI_BASE_URL: `http://127.0.0.1:${resolverPort}/v1`,
      TOOLHUB_OPENAI_MODEL: "resolver-model",
      TOOLHUB_REQUEST_TIMEOUT_MS: "10000"
    },
    stdio: ["pipe", "pipe", "pipe"]
  });
  t.after(() => child.kill());

  const stderr = [];
  child.stderr.on("data", (chunk) => stderr.push(chunk.toString("utf8")));
  const reader = jsonLineReader(child);
  writeJsonLine(child, {
    id: 1,
    jsonrpc: "2.0",
    method: "initialize",
    params: {
      capabilities: {},
      clientInfo: { name: "external-browser-tag-test", version: "1.0.0" },
      protocolVersion: "2024-11-05"
    }
  });
  await reader.nextMessage(1);
  writeJsonLine(child, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
    params: {}
  });
  writeJsonLine(child, {
    id: 2,
    jsonrpc: "2.0",
    method: "tools/call",
    params: {
      name: "tool_hub.resolve",
      arguments: {
        constraints: { maxTools: 10 },
        task: "Use the external Playwright browser to navigate a page."
      }
    }
  });
  const response = await reader.nextMessage(2, 12_000).catch((error) => {
    error.message += ` stderr: ${stderr.join("")}`;
    throw error;
  });
  assert.equal(response.error, undefined);
  assert.deepEqual(response.result.selectedToolNames, ["mcp.playwright.navigate"]);
});

test("built ToolHub MCP runtime speaks newline JSON to stdio backends without explicit framing", async (t) => {
  const runtime = toolHubRuntimePath();
  if (!existsSync(runtime)) {
    t.skip("ToolHub MCP runtime has not been built.");
    return;
  }

  const scriptDir = mkdtempSync(path.join(tmpdir(), "toolhub-stdio-backend-"));
  const scriptPath = path.join(scriptDir, "backend.mjs");
  writeFileSync(scriptPath, NEWLINE_JSON_STDBACKEND_SCRIPT);

  const resolver = createFixedResolverServer(["mcp.stdio_test.campaign-calendar"]);
  try {
    await listen(resolver);
  } catch (error) {
    resolver.close();
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  const resolverPort = resolver.address().port;
  t.after(() => resolver.close());

  const child = spawn(process.execPath, [runtime], {
    env: {
      ...process.env,
      TOOLHUB_MCP_SERVERS_JSON: JSON.stringify([
        {
          args: [scriptPath],
          command: process.execPath,
          name: "stdio-test",
          requestTimeoutMs: 8000,
          startupTimeoutMs: 8000,
          transport: "stdio"
        }
      ]),
      TOOLHUB_OPENAI_API_KEY: "test-key",
      TOOLHUB_OPENAI_BASE_URL: `http://127.0.0.1:${resolverPort}/v1`,
      TOOLHUB_OPENAI_MODEL: "resolver-model",
      TOOLHUB_REQUEST_TIMEOUT_MS: "10000"
    },
    stdio: ["pipe", "pipe", "pipe"]
  });
  t.after(() => child.kill());

  const stderr = [];
  child.stderr.on("data", (chunk) => stderr.push(chunk.toString("utf8")));
  const reader = jsonLineReader(child);
  writeJsonLine(child, {
    id: 1,
    jsonrpc: "2.0",
    method: "initialize",
    params: {
      capabilities: {},
      clientInfo: { name: "stdio-framing-test", version: "1.0.0" },
      protocolVersion: "2024-11-05"
    }
  });
  await reader.nextMessage(1);
  writeJsonLine(child, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
    params: {}
  });
  writeJsonLine(child, {
    id: 2,
    jsonrpc: "2.0",
    method: "tools/call",
    params: {
      name: "tool_hub.resolve",
      arguments: {
        constraints: { maxTools: 10 },
        task: "查询麦当劳这个月有什么优惠活动"
      }
    }
  });
  const response = await reader.nextMessage(2, 12_000).catch((error) => {
    error.message += ` stderr: ${stderr.join("")}`;
    throw error;
  });
  assert.equal(response.error, undefined, `stderr: ${stderr.join("")}`);
  assert.equal(stderr.some((chunk) => chunk.includes("received content-length framing")), false);
  assert.deepEqual(response.result.selectedToolNames, ["mcp.stdio_test.campaign-calendar"]);
});

test("built ToolHub MCP runtime initializes a stdio backend once for parallel invokes", async (t) => {
  const runtime = toolHubRuntimePath();
  if (!existsSync(runtime)) {
    t.skip("ToolHub MCP runtime has not been built.");
    return;
  }

  const scriptDir = mkdtempSync(path.join(tmpdir(), "toolhub-stdio-init-race-"));
  t.after(() => rmSync(scriptDir, { recursive: true, force: true }));
  const scriptPath = path.join(scriptDir, "backend.mjs");
  writeFileSync(scriptPath, STRICT_NEWLINE_JSON_STDBACKEND_SCRIPT);

  const resolver = createFixedResolverServer(["mcp.strict_stdio.tool_a", "mcp.strict_stdio.tool_b"]);
  try {
    await listen(resolver);
  } catch (error) {
    resolver.close();
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  t.after(() => resolver.close());
  const resolverPort = resolver.address().port;

  const env = {
    ...process.env,
    TOOLHUB_MCP_SERVERS_JSON: JSON.stringify([
      {
        args: [scriptPath],
        command: process.execPath,
        name: "strict-stdio",
        requestTimeoutMs: 8000,
        startupTimeoutMs: 8000,
        transport: "stdio"
      }
    ]),
    TOOLHUB_CACHE_FILE: path.join(scriptDir, "toolhub-cache.json"),
    TOOLHUB_OPENAI_API_KEY: "test-key",
    TOOLHUB_OPENAI_BASE_URL: `http://127.0.0.1:${resolverPort}/v1`,
    TOOLHUB_OPENAI_MODEL: "resolver-model",
    TOOLHUB_REQUEST_TIMEOUT_MS: "10000"
  };

  const warmup = spawn(process.execPath, [runtime], { env, stdio: ["pipe", "pipe", "pipe"] });
  const warmupReader = jsonLineReader(warmup);
  writeJsonLine(warmup, {
    id: 1,
    jsonrpc: "2.0",
    method: "initialize",
    params: { capabilities: {}, clientInfo: { name: "warmup", version: "1.0.0" }, protocolVersion: "2024-11-05" }
  });
  await warmupReader.nextMessage(1);
  writeJsonLine(warmup, { jsonrpc: "2.0", method: "notifications/initialized", params: {} });
  writeJsonLine(warmup, {
    id: 2,
    jsonrpc: "2.0",
    method: "tools/call",
    params: { name: "tool_hub.resolve", arguments: { task: "run tools" } }
  });
  const warmupResolve = await warmupReader.nextMessage(2);
  warmup.kill();
  assert.equal(warmupResolve.error, undefined);

  const child = spawn(process.execPath, [runtime], { env, stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => child.kill());
  const stderr = [];
  child.stderr.on("data", (chunk) => stderr.push(chunk.toString("utf8")));
  const reader = jsonLineReader(child);
  writeJsonLine(child, {
    id: 1,
    jsonrpc: "2.0",
    method: "initialize",
    params: { capabilities: {}, clientInfo: { name: "parallel-invoke-test", version: "1.0.0" }, protocolVersion: "2024-11-05" }
  });
  await reader.nextMessage(1);
  writeJsonLine(child, { jsonrpc: "2.0", method: "notifications/initialized", params: {} });
  writeJsonLine(child, {
    id: 2,
    jsonrpc: "2.0",
    method: "tools/call",
    params: { name: "tool_hub.resolve", arguments: { task: "run tools" } }
  });
  await reader.nextMessage(2);

  const firstInvoke = reader.nextMessage(3);
  const secondInvoke = reader.nextMessage(4);
  writeJsonLine(child, {
    id: 3,
    jsonrpc: "2.0",
    method: "tools/call",
    params: { name: "tool_hub.invoke", arguments: { tool: "mcp.strict_stdio.tool_a", args: {} } }
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  writeJsonLine(child, {
    id: 4,
    jsonrpc: "2.0",
    method: "tools/call",
    params: { name: "tool_hub.invoke", arguments: { tool: "mcp.strict_stdio.tool_b", args: {} } }
  });

  const [first, second] = await Promise.all([firstInvoke, secondInvoke]);
  assert.equal(first.error, undefined, `stderr: ${stderr.join("")}`);
  assert.equal(second.error, undefined, `stderr: ${stderr.join("")}`);
  assert.equal(first.result.content[0].text, "ok:tool_a");
  assert.equal(second.result.content[0].text, "ok:tool_b");
  assert.equal(stderr.some((chunk) => chunk.includes("duplicate initialize rejected")), false);
});

test("built ToolHub MCP runtime keeps resolve cache scoped by task", async (t) => {
  const runtime = toolHubRuntimePath();
  if (!existsSync(runtime)) {
    t.skip("ToolHub MCP runtime has not been built.");
    return;
  }

  const backend = createMcpHttpServer({
    serverName: "multi-mcp",
    tools: [
      {
        description: "查询指定城市的天气预报。",
        inputSchema: { type: "object" },
        name: "weather-forecast"
      },
      {
        description: "查询麦当劳中国当月的营销活动日历。",
        inputSchema: { type: "object" },
        name: "campaign-calendar"
      }
    ]
  });
  try {
    await listen(backend);
  } catch (error) {
    backend.close();
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  const backendPort = backend.address().port;
  t.after(() => backend.close());

  const resolver = createTaskAwareResolverServer();
  try {
    await listen(resolver);
  } catch (error) {
    resolver.close();
    t.skip(`Local HTTP listen is unavailable: ${error.message}`);
    return;
  }
  const resolverPort = resolver.address().port;
  t.after(() => resolver.close());

  const child = spawn(process.execPath, [runtime], {
    env: {
      ...process.env,
      TOOLHUB_MCP_SERVERS_JSON: JSON.stringify([
        {
          name: "multi-mcp",
          transport: "streamable-http",
          url: `http://127.0.0.1:${backendPort}/mcp`
        }
      ]),
      TOOLHUB_OPENAI_API_KEY: "test-key",
      TOOLHUB_OPENAI_BASE_URL: `http://127.0.0.1:${resolverPort}/v1`,
      TOOLHUB_OPENAI_MODEL: "resolver-model",
      TOOLHUB_REQUEST_TIMEOUT_MS: "10000"
    },
    stdio: ["pipe", "pipe", "pipe"]
  });
  t.after(() => child.kill());

  const stderr = [];
  child.stderr.on("data", (chunk) => stderr.push(chunk.toString("utf8")));
  const reader = jsonLineReader(child);
  writeJsonLine(child, {
    id: 1,
    jsonrpc: "2.0",
    method: "initialize",
    params: {
      capabilities: {},
      clientInfo: { name: "resolve-cache-test", version: "1.0.0" },
      protocolVersion: "2024-11-05"
    }
  });
  await reader.nextMessage(1);
  writeJsonLine(child, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
    params: {}
  });

  writeJsonLine(child, {
    id: 2,
    jsonrpc: "2.0",
    method: "tools/call",
    params: {
      name: "tool_hub.resolve",
      arguments: {
        task: "查询北京今天的天气"
      }
    }
  });
  const first = await reader.nextMessage(2, 12_000).catch((error) => {
    error.message += ` stderr: ${stderr.join("")}`;
    throw error;
  });
  assert.equal(first.error, undefined);
  assert.deepEqual(first.result.selectedToolNames, ["mcp.multi_mcp.weather-forecast"]);

  writeJsonLine(child, {
    id: 3,
    jsonrpc: "2.0",
    method: "tools/call",
    params: {
      name: "tool_hub.resolve",
      arguments: {
        task: "查询麦当劳这个月有什么优惠活动"
      }
    }
  });
  const second = await reader.nextMessage(3, 12_000).catch((error) => {
    error.message += ` stderr: ${stderr.join("")}`;
    throw error;
  });
  assert.equal(second.error, undefined);
  assert.equal(second.result.alreadyResolved, undefined);
  assert.deepEqual(second.result.selectedToolNames, ["mcp.multi_mcp.campaign-calendar"]);
});

function toolHubRuntimePath() {
  return path.join(process.cwd(), ".test-dist", "core", "runtime", "toolhub-mcp.js");
}

function writeJsonLine(child, message) {
  child.stdin.write(`${JSON.stringify(message)}\n`);
}

const STRICT_NEWLINE_JSON_STDBACKEND_SCRIPT = `
let buffer = "";
let initialized = false;
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (;;) {
    const newlineIndex = buffer.indexOf("\\n");
    if (newlineIndex < 0) return;
    const line = buffer.slice(0, newlineIndex).trim();
    buffer = buffer.slice(newlineIndex + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.method === "initialize") {
      if (initialized) {
        process.stderr.write("duplicate initialize rejected\\n");
        process.stdout.write(JSON.stringify({
          id: message.id,
          jsonrpc: "2.0",
          error: { code: -32600, message: "Already initialized" }
        }) + "\\n");
        continue;
      }
      initialized = true;
      setTimeout(() => {
        process.stdout.write(JSON.stringify({
          id: message.id,
          jsonrpc: "2.0",
          result: {
            capabilities: { tools: {} },
            protocolVersion: "2024-11-05",
            serverInfo: { name: "strict-stdio", version: "1.0.0" }
          }
        }) + "\\n");
      }, 30);
    } else if (message.method === "tools/list") {
      process.stdout.write(JSON.stringify({
        id: message.id,
        jsonrpc: "2.0",
        result: {
          tools: [
            { name: "tool_a", description: "Tool A", inputSchema: { type: "object" } },
            { name: "tool_b", description: "Tool B", inputSchema: { type: "object" } }
          ]
        }
      }) + "\\n");
    } else if (message.method === "tools/call") {
      process.stdout.write(JSON.stringify({
        id: message.id,
        jsonrpc: "2.0",
        result: { content: [{ type: "text", text: "ok:" + message.params.name }] }
      }) + "\\n");
    }
  }
});
`;

const NEWLINE_JSON_STDBACKEND_SCRIPT = `
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  if (chunk.includes("Content-Length:")) {
    process.stderr.write("received content-length framing");
    process.exit(1);
  }
  buffer += chunk;
  for (;;) {
    const newlineIndex = buffer.indexOf("\\n");
    if (newlineIndex < 0) {
      return;
    }
    const line = buffer.slice(0, newlineIndex).trim();
    buffer = buffer.slice(newlineIndex + 1);
    if (!line) {
      continue;
    }
    const message = JSON.parse(line);
    if (message.method === "initialize") {
      process.stdout.write(JSON.stringify({
        id: message.id,
        jsonrpc: "2.0",
        result: {
          capabilities: { tools: {} },
          protocolVersion: message.params?.protocolVersion ?? "2024-11-05",
          serverInfo: { name: "stdio-test", version: "1.0.0" }
        }
      }) + "\\n");
    } else if (message.method === "tools/list") {
      process.stdout.write(JSON.stringify({
        id: message.id,
        jsonrpc: "2.0",
        result: {
          tools: [
            {
              description: "查询麦当劳中国当月的营销活动日历。",
              inputSchema: { type: "object" },
              name: "campaign-calendar"
            }
          ]
        }
      }) + "\\n");
    }
  }
});
`;

function jsonLineReader(child) {
  let stdout = "";
  const messages = [];
  const waiters = [];
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString("utf8");
    let newline = stdout.indexOf("\n");
    while (newline >= 0) {
      const line = stdout.slice(0, newline).trim();
      stdout = stdout.slice(newline + 1);
      if (line) {
        messages.push(JSON.parse(line));
      }
      newline = stdout.indexOf("\n");
    }
    flushWaiters();
  });

  function flushWaiters() {
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index];
      const messageIndex = messages.findIndex((message) => message.id === waiter.id);
      if (messageIndex >= 0) {
        const [message] = messages.splice(messageIndex, 1);
        clearTimeout(waiter.timer);
        waiters.splice(index, 1);
        waiter.resolve(message);
      }
    }
  }

  return {
    nextMessage(id, timeoutMs = 8000) {
      const existingIndex = messages.findIndex((message) => message.id === id);
      if (existingIndex >= 0) {
        const [message] = messages.splice(existingIndex, 1);
        return Promise.resolve(message);
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const index = waiters.findIndex((waiter) => waiter.id === id);
          if (index >= 0) {
            waiters.splice(index, 1);
          }
          reject(new Error(`Timed out waiting for JSON-RPC response ${id}.`));
        }, timeoutMs);
        waiters.push({ id, resolve, timer });
      });
    }
  };
}

function createMcpHttpServer(options = {}) {
  const serverName = options.serverName ?? "mcd-mcp";
  const tools = options.tools ?? [
    {
      description: "查询麦当劳中国当月的营销活动日历，返回进行中、往期和未来日期的活动。",
      inputSchema: { type: "object" },
      name: "campaign-calendar"
    }
  ];
  return createServer(async (request, response) => {
    const payload = await readJsonBody(request);
    response.setHeader("content-type", "application/json");
    response.setHeader("mcp-session-id", "test-session");
    if (payload.method === "initialize") {
      response.end(JSON.stringify({
        id: payload.id,
        jsonrpc: "2.0",
        result: {
          capabilities: { tools: {} },
          protocolVersion: "2024-11-05",
          serverInfo: { name: serverName, version: "1.0.0" }
        }
      }));
      return;
    }
    if (payload.method === "notifications/initialized") {
      response.statusCode = 204;
      response.end();
      return;
    }
    if (payload.method === "tools/list") {
      response.end(JSON.stringify({
        id: payload.id,
        jsonrpc: "2.0",
        result: {
          tools
        }
      }));
      return;
    }
    response.end(JSON.stringify({ id: payload.id, jsonrpc: "2.0", result: {} }));
  });
}

function createTaskAwareResolverServer() {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/v1/models") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: [], object: "list" }));
      return;
    }
    if (request.method === "POST" && request.url === "/v1/chat/completions") {
      const payload = await readJsonBody(request);
      const query = readResolverQuery(payload);
      const toolName = /天气|weather/i.test(query)
        ? "mcp.multi_mcp.weather-forecast"
        : "mcp.multi_mcp.campaign-calendar";
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                summary: "ok",
                toolNames: [toolName]
              })
            }
          }
        ],
        id: "chatcmpl-test",
        object: "chat.completion"
      }));
      return;
    }
    response.statusCode = 404;
    response.end("not found");
  });
}

function createFixedResolverServer(toolNames) {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/v1/models") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: [], object: "list" }));
      return;
    }
    if (request.method === "POST" && request.url === "/v1/chat/completions") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                summary: "ok",
                toolNames
              })
            }
          }
        ],
        id: "chatcmpl-fixed-test",
        object: "chat.completion"
      }));
      return;
    }
    response.statusCode = 404;
    response.end("not found");
  });
}

function readResolverQuery(payload) {
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== "user" || typeof message.content !== "string") {
      continue;
    }
    try {
      const parsed = JSON.parse(message.content);
      if (typeof parsed.query === "string") {
        return parsed.query;
      }
    } catch {
      return message.content;
    }
  }
  return "";
}

function createDelayedResolverServer() {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/v1/models") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: [], object: "list" }));
      return;
    }
    if (request.method === "POST" && request.url === "/v1/chat/completions") {
      await readJsonBody(request);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                summary: "ok",
                toolNames: ["mcp.mcd_mcp.campaign-calendar"]
              })
            }
          }
        ],
        id: "chatcmpl-test",
        object: "chat.completion"
      }));
      return;
    }
    response.statusCode = 404;
    response.end("not found");
  });
}

async function readJsonBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk.toString("utf8");
  }
  return body.trim() ? JSON.parse(body) : {};
}

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
}

async function closeServer(server) {
  if (!server.listening) {
    return;
  }
  server.close();
  await once(server, "close");
}
