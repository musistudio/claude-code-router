import type { CatalogEntry } from "./toolhub-mcp";

// Compatibility for already generated miwu-toolhub profiles. New profiles
// register the browser directly and never send it through discovery.
export function legacyBrowserBundle(task: string, selected: CatalogEntry[], catalog: CatalogEntry[]) {
  if (!catalog.some(isBrowserAutomationTool)) return selected;
  const preferred = getDeterministicTaskTools(task, catalog);
  return expandToolBundleWithCompanionTools(preferred.length ? preferred : selected, catalog);
}

function getDeterministicTaskTools(taskText: string, catalog: CatalogEntry[]): CatalogEntry[] {
  if (!taskWantsChromeLoginImport(taskText)) {
    return [];
  }
  return [
    catalog.find((tool) => isBrowserAutomationTool(tool) && tool.remoteToolName === "browser_chrome_login_import"),
    catalog.find((tool) => isBrowserAutomationTool(tool) && tool.remoteToolName === "browser_chrome_login_import_status")
  ].filter((tool): tool is CatalogEntry => Boolean(tool));
}

function taskWantsChromeLoginImport(taskText: string): boolean {
  const normalizedText = taskText.toLowerCase();
  return normalizedText.includes("browser_chrome_login_import") ||
    /(chrome|谷歌浏览器|浏览器).*(login|signin|auth|cookie|localstorage|local storage|session|登录态|登录状态|登录信息|本地存储|cookie)/.test(normalizedText) ||
    /(import|导入|迁移|同步).*(chrome|谷歌浏览器).*(login|signin|auth|cookie|localstorage|local storage|session|登录态|登录状态|登录信息|本地存储)/.test(normalizedText) ||
    /(登录态|登录状态|登录信息).*(chrome|谷歌浏览器|浏览器).*(导入|迁移|同步)/.test(normalizedText);
}

function expandToolBundleWithCompanionTools(selectedTools: CatalogEntry[], catalog: CatalogEntry[]): CatalogEntry[] {
  const output = [...selectedTools];
  const selectedNames = new Set(output.map((tool) => tool.toolName));
  const selectedRemoteNames = new Set(output.map((tool) => tool.remoteToolName));
  const hasBrowserAutomationTool = output.some((tool) => isBrowserAutomationTool(tool));
  const hasHandoffRequestTool = output.some((tool) =>
    isBrowserAutomationTool(tool) &&
    (tool.remoteToolName === "browser_handoff_request" || tool.remoteToolName === "askHumanHelp")
  );
  const hasChromeLoginImportTool = output.some((tool) =>
    isBrowserAutomationTool(tool) &&
    tool.remoteToolName === "browser_chrome_login_import"
  );
  const companionRemoteNames = new Set<string>();

  if (hasBrowserAutomationTool) {
    companionRemoteNames.add("browser_handoff_request");
    companionRemoteNames.add("browser_handoff_status");
    companionRemoteNames.add("browser_handoff_wait");
  }
  if (hasHandoffRequestTool) {
    companionRemoteNames.add("browser_handoff_wait");
  }
  if (hasChromeLoginImportTool) {
    companionRemoteNames.add("browser_chrome_login_import_status");
  }

  for (const remoteToolName of companionRemoteNames) {
    if (selectedRemoteNames.has(remoteToolName)) {
      continue;
    }
    const companion = catalog.find((tool) =>
      isBrowserAutomationTool(tool) &&
      tool.remoteToolName === remoteToolName &&
      !selectedNames.has(tool.toolName)
    );
    if (companion) {
      output.push(companion);
      selectedNames.add(companion.toolName);
      selectedRemoteNames.add(companion.remoteToolName);
    }
  }

  return output;
}

function isBrowserAutomationTool(tool: CatalogEntry): boolean {
  return tool.serverName === "miwu-browser-automation" ||
    tool.serverId === "miwu-browser-automation" ||
    tool.serverNamespace === "miwu_browser_automation" ||
    tool.toolName.startsWith("mcp.miwu_browser_automation.");
}
