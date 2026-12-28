import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createToolHubRuntimeReader } from "@miwu/core/mcp/toolhub-runtime-reader.ts";

test("profile writes keep the host's ToolHub runtime across a clean rebuild", t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "miwu-toolhub-rebuild-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = path.join(dir, "toolhub-mcp.js");
  writeFileSync(entry, "original");
  const running = createToolHubRuntimeReader(entry, () => [entry]);
  rmSync(entry);
  assert.equal(running(), "original");

  const starting = createToolHubRuntimeReader(entry, () => [entry]);
  assert.equal(starting(), undefined);
  writeFileSync(entry, "");
  assert.equal(starting(), undefined);
  writeFileSync(entry, "rebuilt");
  assert.equal(starting(), "rebuilt");
  assert.equal(running(), "original");
});
