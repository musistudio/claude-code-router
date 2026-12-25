// Tests and unbundled development exercise the complete source tree.
declare const __CCR_AGENTCLAW__: boolean;
declare const __CCR_BROWSER_TOOLS__: boolean;
declare const __CCR_PRODUCT_APPS__: boolean;
export const agentClawEnabled = typeof __CCR_AGENTCLAW__ === "undefined" || __CCR_AGENTCLAW__;
export const browserToolsEnabled = typeof __CCR_BROWSER_TOOLS__ === "undefined" || __CCR_BROWSER_TOOLS__;
export const bundledProductApps = typeof __CCR_PRODUCT_APPS__ === "undefined" || __CCR_PRODUCT_APPS__;
