// Tests and unbundled development exercise the complete source tree.
declare const __MIWU_AGENTCLAW__: boolean;
declare const __MIWU_BROWSER_TOOLS__: boolean;
declare const __MIWU_PRODUCT_APPS__: boolean;
export const agentClawEnabled = typeof __MIWU_AGENTCLAW__ === "undefined" || __MIWU_AGENTCLAW__;
export const browserToolsEnabled = typeof __MIWU_BROWSER_TOOLS__ === "undefined" || __MIWU_BROWSER_TOOLS__;
export const bundledProductApps = typeof __MIWU_PRODUCT_APPS__ === "undefined" || __MIWU_PRODUCT_APPS__;
