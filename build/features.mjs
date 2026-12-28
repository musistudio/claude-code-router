import path from "node:path";

const supported = ["agentclaw", "browser-tools", "product-apps"];

export function resolveFeatures(input = "") {
  const selected = new Set(input.split(",").map(value => value.trim()).filter(Boolean));
  for (const feature of selected) {
    if (feature !== "all" && !supported.includes(feature)) throw new Error("Unknown miwu feature: " + feature);
  }
  const has = name => selected.has("all") || selected.has(name);
  return { agentClaw: has("agentclaw"), browserTools: has("browser-tools"), productApps: has("product-apps") };
}

export const features = resolveFeatures(process.argv.includes("--full") ? "all" : process.env.MIWU_FEATURES);

// Keep the IPC contract stable for older renderers, without pulling the optional
// service implementations or their dependencies into a compact build.
export function configureFeatures(build, flags = features) {
  Object.assign(build.initialOptions.define ??= {}, {
    __MIWU_AGENTCLAW__: JSON.stringify(flags.agentClaw),
    __MIWU_BROWSER_TOOLS__: JSON.stringify(flags.browserTools),
    __MIWU_PRODUCT_APPS__: JSON.stringify(flags.productApps)
  });
  if (!flags.agentClaw) {
    build.onResolve({ filter: /\/bot-gateway\/worker-source$/ }, args => ({
      path: path.resolve(args.resolveDir, "../bot-gateway/disabled-worker-source.ts")
    }));
    const unavailable = names => ({
      contents: 'function unavailable() { throw new Error("AgentClaw is not included in this build."); }\n' +
        names.map(name => "export const " + name + " = unavailable;").join("\n")
    });
    build.onLoad({ filter: /[/\\]bot-gateway[/\\]handoff-scan-service\.ts$/ }, () =>
      unavailable(["scanBotHandoffWifiTargets", "scanBotHandoffBluetoothTargets"]));
    build.onLoad({ filter: /[/\\]bot-gateway[/\\]qr-login-service\.ts$/ }, () =>
      unavailable(["startBotGatewayQrLogin", "waitBotGatewayQrLogin", "cancelBotGatewayQrLogin"]));
    build.onLoad({ filter: /[/\\]bot-gateway-qr-window-service\.ts$/ }, () =>
      unavailable(["openBotGatewayQrWindow", "closeBotGatewayQrWindow"]));
  }
  if (!flags.browserTools) {
    build.onLoad({ filter: /[/\\]browser-automation-mcp\.ts$/ }, () => ({
      contents: "export const browserAutomationMcpService = undefined;"
    }));
    build.onLoad({ filter: /[/\\]chrome-login-import\.ts$/ }, () => ({
      contents: 'export const chromeLoginImportService = { getJob() {}, createJob() { throw new Error("Chrome import is not included in this build."); } };'
    }));
  }
}
