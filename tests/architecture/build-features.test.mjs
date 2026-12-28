import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { configureFeatures, resolveFeatures } from "../../build/features.mjs";

const requireFromRoot = createRequire(path.resolve("package.json"));

test("build features are opt-in, composable and validated", () => {
  assert.deepEqual(resolveFeatures(), { agentClaw: false, browserTools: false, productApps: false });
  assert.deepEqual(resolveFeatures("browser-tools, product-apps"), { agentClaw: false, browserTools: true, productApps: true });
  assert.deepEqual(resolveFeatures("all"), { agentClaw: true, browserTools: true, productApps: true });
  assert.throws(() => resolveFeatures("agentclw"), /Unknown miwu feature/);
});

test("generated middleware runs without a messaging worker or SDK in a compact build", async () => {
  const esbuild = requireFromRoot("esbuild");
  for (const feature of ["", "agentclaw"]) {
    const result = await esbuild.build({
      entryPoints: ["packages/core/src/agents/codex/cli-middleware-runtime.ts"],
      bundle: true, write: false, platform: "node", format: "cjs",
      plugins: [{ name: "features", setup(build) { configureFeatures(build, resolveFeatures(feature)); } }]
    });
    const module = { exports: {} };
    runInNewContext(result.outputFiles[0].text, { module, require: requireFromRoot });
    const script = module.exports.codexCliMiddlewareRuntimeScript();
    assert.equal(script.includes("class OpenCodeBotWorker"), Boolean(feature));
    assert.equal(script.includes("MIWU_OPENCODE_BOT_WORKER"), Boolean(feature));
    const start = script.lastIndexOf("main().catch(");
    assert.ok(start > 0);
    const context = {
      require: requireFromRoot,
      process: { platform: process.platform, env: feature ? {} : {
        MIWU_BOT_GATEWAY_ENABLED: "1", MIWU_BOT_GATEWAY_PLATFORM: "telegram"
      } }
    };
    // Load the same generated source that normal CLI agents use, without spawning an agent.
    runInNewContext(script.slice(0, start), context);
    assert.equal(context.botGatewayCliCaptureEnabled(), false);
    context.botBridge().handleJsonRpcLine("{}");
    await context.botBridge().stop();
  }
});
