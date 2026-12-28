import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { McpToolsView } from "@miwu/ui/pages/home/components/mcp-tools.tsx";
import { fallbackConfig } from "@miwu/ui/pages/home/shared/fallbacks.ts";
import { AppI18nContext, appCopy } from "@miwu/ui/pages/home/shared/i18n.tsx";
import { appConfigFixture } from "../fixtures/index.ts";

test("McpToolsView unifies built-in tools and MCP servers without redundant discovery controls", () => {
  const config = appConfigFixture();
  const toolHub = {
    ...fallbackConfig.toolHub,
    enabled: true,
    serverTools: {
      mode: "auto" as const,
      webSearch: { provider: "tavily" as const, env: { TAVILY_API_KEY: "secret" } },
      webFetch: true,
      remoteMcpServers: ["docs"]
    }
  };

  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <McpToolsView
        copy={appCopy.en}
        desktop
        mcpServers={[
          { name: "filesystem", transport: "stdio", command: "npx", args: ["-y", "fs"], mode: "direct" },
          { name: "docs", transport: "streamable-http", url: "https://docs.example.test/mcp", mode: "deferred" },
          { name: "internal", transport: "stdio", command: "node", args: [], mode: "fusion" }
        ]}
        onChange={() => undefined}
        onChangeMcpServers={() => undefined}
        providers={config.Providers}
        toolHub={toolHub}
      />
    </AppI18nContext.Provider>
  );

  // Two unified sections: Built-in tools + MCP servers
  assert.equal((html.match(/data-toolhub-section=""/g) ?? []).length, 2);
  assert.match(html, /Built-in tools/);
  assert.match(html, /MCP servers/);
  assert.match(html, /Add MCP server/);
  assert.doesNotMatch(html, />Import JSON<\/button>/);
  assert.match(html, /aria-label="Web search"/);
  assert.match(html, /aria-label="Read web pages"/);
  assert.match(html, /aria-label="TAVILY_API_KEY"/);
  assert.match(html, /aria-label="Image generation and editing"/);

  // Remote server tool toggle is unified inline only on remote HTTP/SSE rows
  assert.match(html, /aria-label="docs Server tool"/);
  assert.doesNotMatch(html, /aria-label="filesystem Server tool"/);

  // Only non-default access modes render a badge; default deferred servers stay quiet
  assert.match(html, />Direct</);
  assert.match(html, />Disabled</);
  assert.doesNotMatch(html, /Fusion/i);
  assert.doesNotMatch(html, />On demand</);
  assert.doesNotMatch(html, /aria-label="On-demand discovery"/);

  // Removed unnecessary low-level knobs do not clutter the view
  assert.doesNotMatch(html, /Tool Search mode/);
  assert.doesNotMatch(html, /MCP proxy fallback model/);
  assert.doesNotMatch(html, /Max tools per local search/);
  assert.doesNotMatch(html, /Codex live search/);
  assert.doesNotMatch(html, /Page reader/);
  assert.doesNotMatch(html, /Remote MCP access/);
});

test("McpToolsView renders clean empty state and hides web search sub-options when disabled", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <McpToolsView
        copy={appCopy.zh}
        desktop
        mcpServers={[]}
        onChange={() => undefined}
        onChangeMcpServers={() => undefined}
        providers={[]}
        toolHub={fallbackConfig.toolHub}
      />
    </AppI18nContext.Provider>
  );

  assert.match(html, /内置工具/);
  assert.match(html, /MCP 服务/);
  assert.match(html, /未配置 MCP 服务/);
  assert.doesNotMatch(html, /Fusion/i);
  assert.doesNotMatch(html, /按需发现/);
  assert.doesNotMatch(html, /读取网页正文/);
  assert.doesNotMatch(html, /远程 MCP 访问/);
});
