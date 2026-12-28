import assert from "node:assert/strict";
import test from "node:test";
import {
  createMcpServerDraftFromUnknown,
  mcpServerConfigFromDraft,
  normalizeMcpServers,
  validateMcpServerDraft
} from "@miwu/ui/pages/home/shared/virtual-models.ts";
import { replaceGlobalMcpServers } from "@miwu/ui/pages/home/shared/config.ts";
import { fallbackConfig } from "@miwu/ui/pages/home/shared/fallbacks.ts";

test("MCP server drafts accept streamablehttp type alias", () => {
  const draft = createMcpServerDraftFromUnknown({
    headers: {
      Authorization: "Bearer YOUR_MCP_TOKEN"
    },
    name: "mcd-mcp",
    type: "streamablehttp",
    url: "https://mcp.mcd.cn"
  });

  assert.equal(draft.transport, "streamable-http");
  assert.equal(validateMcpServerDraft(draft), "");

  const config = mcpServerConfigFromDraft(draft, [], undefined);
  assert.equal(config.transport, "streamable-http");
  assert.equal(config.name, "mcd-mcp");
  assert.equal(config.url, "https://mcp.mcd.cn");
  assert.equal(config.headers.Authorization, "Bearer YOUR_MCP_TOKEN");
});

test("MCP settings preserve modes and ordered stdio arguments across edits", () => {
  const args = ["--file", "a,b", "--file", "b", "", "  padded "];
  for (const mode of ["direct", "deferred", "fusion", undefined]) {
    const [server] = normalizeMcpServers([{ name: "example", command: "test", transport: "stdio", mode, args }]);
    assert.equal(server.mode, mode);
    assert.deepEqual(server.args, args);
    assert.deepEqual(normalizeMcpServers([server]), [server]);
  }
});

test("replaceGlobalMcpServers auto-enables discovery when deferred servers exist", () => {
  const withDeferred = replaceGlobalMcpServers(fallbackConfig, [
    { name: "mcd-mcp", transport: "streamable-http", url: "https://mcp.mcd.cn", mode: "deferred" }
  ]);
  assert.equal(withDeferred.toolHub.enabled, true);

  const onlyDirect = replaceGlobalMcpServers(fallbackConfig, [
    { name: "local", transport: "stdio", command: "node", mode: "direct" }
  ]);
  assert.equal(onlyDirect.toolHub.enabled, false);
});
