import path from "node:path";
import type { GatewayPluginConfig } from "@miwu/core/contracts/app";
import type { PluginTestStep, PluginTestSuite } from "./automation-types";
import { CliError, diagnostic } from "./cli-error";
import type { Options } from "./edits";
import { isObject, readJson, validateInput } from "./inputs";
import { prepareDebug } from "./plugin-debug";

export function starterSuite(template: string, id: string): PluginTestSuite {
  const step: PluginTestStep = template === "page" ?
    { request: { mode: "setup" }, expect: { state: "loaded", pages: ["main"] } } :
    template === "route" ?
    { request: { path: "/plugins/" + id + "/health" }, expect: { status: 200, body: { ok: true, plugin: id } } } :
    template === "app" ? { request: { path: "/" }, expect: { status: 200, body: { id, method: "GET" } } } :
    template === "browser" ? { request: { mode: "browser" }, expect: { meters: [{ id: "balance", remaining: 42.5 }] } } :
    { request: { mode: "transform", body: { model: "demo" } }, expect: { transform: { body: { model: "demo", metadata: { source: id } } } } };
  return { tests: [{ name: template + " smoke", ...step }] };
}

// Partial objects, exact arrays. Do not leak raw values into assertion messages.
function compare(expected: unknown, actual: unknown, field: string, failures: string[]): void {
  if (failures.length >= 20) return;
  if (isObject(expected) && isObject(actual)) {
    for (const [key, value] of Object.entries(expected)) {
      compare(value, Object.hasOwn(actual, key) ? actual[key] : undefined, field + "." + key, failures);
    }
  } else if (Array.isArray(expected) && Array.isArray(actual) && expected.length === actual.length) {
    expected.forEach((value, i) => compare(value, actual[i], field + "[" + i + "]", failures));
  } else if (!Object.is(expected, actual)) {
    failures.push(field + (actual === undefined ? " missing" : " mismatch"));
  }
}

function verify(step: PluginTestStep, result: Record<string, unknown>, logs: string, i: number) {
  const { logsContain, ...expected } = step.expect;
  const failures: string[] = [];
  const label = "steps[" + i + "]";
  const response = isObject(result.response) ? result.response : {};
  if (typeof response.status === "number" && response.status >= 400 && expected.status === undefined && expected.response?.status === undefined) {
    failures.push(label + " unexpected HTTP " + response.status);
  }
  compare(expected, { ...result, status: response.status, body: response.body, headers: response.headers }, label, failures);
  if (logsContain !== undefined && !logs.includes(logsContain)) failures.push(label + ".logsContain mismatch");
  return failures;
}

function stepOptions(step: PluginTestStep, config: unknown, timeout: string, browser: boolean) {
  if (!Object.keys(step.expect).length) throw Error("Expected at least one assertion per step.");
  const flags: Options = new Map([["--timeout", timeout]]);
  if (browser) flags.set("--browser", "fixture");
  if (config !== undefined) flags.set("--config", JSON.stringify(config));
  for (const [name, value] of Object.entries(step.request ?? {})) {
    const flag = "--" + name.replace(/[A-Z]/g, c => "-" + c.toLowerCase());
    flags.set(flag, typeof value === "string" && !["body", "fixture"].includes(name) ? value : JSON.stringify(value));
  }
  return flags;
}

export async function testPlugin(plugin: GatewayPluginConfig, directory: string, options: Options, signal?: AbortSignal) {
  const file = options.get("--file") ?? path.join(directory, "plugin.test.json");
  const suite = readJson(file === "-" ? "-" : "@" + file) as PluginTestSuite;
  try { validateInput(suite, "PluginTestSuite"); }
  catch (error) { throw new CliError("VALIDATION_FAILED", diagnostic(error).error); }
  if (!suite.tests.length || suite.tests.length > 100) throw new CliError("VALIDATION_FAILED", "Use 1 to 100 plugin tests.");
  const names = new Set<string>();
  const tests = suite.tests.map(({ name, config, request, expect, steps }, index) => {
    try {
      if (!name.trim() || names.has(name)) throw Error("Use unique nonempty test names.");
      names.add(name);
      if (steps ? request || expect || !steps.length || steps.length > 32 : !expect) {
        throw Error("Use request and expect, or 1 to 32 steps with individual expectations.");
      }
      const sequence = steps ?? [{ request, expect: expect! }];
      const browser = sequence.some(s => s.request?.mode === "browser");
      const inputs = sequence.map(step => stepOptions(step, config, options.get("--timeout") ?? "10000", browser));
      return { name, sequence, run: prepareDebug(plugin, inputs, true) };
    } catch (error) {
      throw new CliError("VALIDATION_FAILED", "tests[" + index + "]: " + diagnostic(error).error);
    }
  });
  const filter = options.get("--name");
  if (filter && !names.has(filter)) throw new CliError("RESOURCE_NOT_FOUND", "Unknown plugin test name.");
  const results = [];
  for (const test of tests) {
    if (filter && filter !== test.name) continue;
    signal?.throwIfAborted();
    const { name, sequence } = test;
    try {
      const result = await test.run(signal) as { steps: Record<string, unknown>[]; logs: string; durationMs: number };
      const failures = sequence.flatMap((step, i) => verify(step, result.steps[i], result.logs, i));
      results.push({ name, ok: !failures.length, durationMs: result.durationMs, steps: sequence.length,
        ...(failures.length ? { failures, logs: result.logs } : {}) });
    } catch (error) {
      signal?.throwIfAborted();
      const { error: message, code } = diagnostic(error);
      results.push({ name, ok: false, error: message, errorCode: code });
    }
  }
  const failed = results.filter(item => !item.ok).length;
  if (failed && !options.has("--watch")) process.exitCode = 1;
  return { id: plugin.id, ok: !failed, ...(failed ? { errorCode: "TEST_FAILED" } : {}),
    total: results.length, passed: results.length - failed, failed, results };
}
