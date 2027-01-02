import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { listMcpServerTools } from "@ccr/core/mcp/tool-discovery.ts";

test("newline-json MCP discovery keeps a UTF-8 character split across stdio chunks", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ccr-mcp-stdio-utf8-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const serverFile = path.join(dir, "fake-mcp-server.cjs");
  const text = "안녕하세요 汉字";
  writeFileSync(serverFile, [
    "const readline = require('node:readline');",
    "const text = " + JSON.stringify(text) + ";",
    "const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });",
    "input.on('line', (line) => {",
    "  if (!line.trim()) return;",
    "  const message = JSON.parse(line);",
    "  if (message.id === undefined) return;",
    "  const result = message.method === 'initialize'",
    "    ? { capabilities: {}, serverInfo: { name: 'fake', version: '1.0.0' } }",
    "    : message.method === 'tools/list'",
    "      ? { tools: [{ name: 'utf8-tool', description: text, inputSchema: { type: 'object', properties: {} } }] }",
    "      : {};",
    "  const response = JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\\n';",
    "  if (message.method !== 'tools/list') {",
    "    process.stdout.write(response);",
    "    return;",
    "  }",
    "  const bytes = Buffer.from(response, 'utf8');",
    "  const at = bytes.indexOf(Buffer.from('안', 'utf8')) + 1;",
    "  process.stdout.write(bytes.subarray(0, at));",
    "  setTimeout(() => process.stdout.write(bytes.subarray(at)), 200);",
    "});",
    ""
  ].join("\n"));
  const tools = await listMcpServerTools({
    name: "utf8-stdio",
    protocolVersion: "2024-11-05",
    requestTimeoutMs: 5000,
    startupTimeoutMs: 5000,
    transport: "stdio",
    command: process.execPath,
    args: [serverFile],
    env: {},
    stdioMessageMode: "newline-json"
  });
  assert.equal(tools.length, 1);
  assert.equal(tools[0].description, text);
  assert.ok(!tools[0].description.includes("\uFFFD"));
});
