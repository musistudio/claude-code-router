import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { windowsBatchSetLine, windowsBatchSpawnArgs } from "@ccr/core/platform/windows-batch.ts";
import { profileLaunchSpawnCommand } from "@ccr/core/profiles/launch-core.ts";

const specialValue = 'Habilynx/glm-5.3 (self hosted) 100% ^ & | < > "preview"';

test("Windows batch environment assignments use matching unquoted escaping", () => {
  assert.equal(
    windowsBatchSetLine("ANTHROPIC_MODEL", specialValue),
    'set ANTHROPIC_MODEL=Habilynx/glm-5.3 ^(self hosted^) 100%% ^^ ^& ^| ^< ^> ^"preview^"'
  );
  assert.equal(
    windowsBatchSetLine("CCR_CODEX_MODEL", "line one\r\nline two", "  "),
    "  set CCR_CODEX_MODEL=line one line two"
  );
});

test("Windows batch environment assignments preserve special characters in the child environment", { skip: process.platform !== "win32" }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-windows-batch-env-"));
  const script = path.join(root, "env-round-trip.cmd");
  try {
    writeFileSync(script, [
      "@echo off",
      windowsBatchSetLine("CCR_TEST_MODEL", specialValue),
      "set CCR_TEST_MODEL",
      ""
    ].join("\r\n"));

    const result = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", script], {
      encoding: "utf8"
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), `CCR_TEST_MODEL=${specialValue}`);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("Windows batch arguments stay inside one quoted string", () => {
  assert.deepEqual(
    windowsBatchSpawnArgs("C:\\my bin\\pi.cmd", ["fix the bug", 'say "hi" & exit', "C:\\my dir\\", "100%", "one\r\ntwo", ""]),
    ["/d", "/e:on", "/v:off", "/s", "/c", '""C:\\my bin\\pi.cmd" "fix the bug" "say ""hi"" & exit" "C:\\my dir\\\\" "100%%cd:~,%" "one two" """']
  );
});

test("profile launches pass arguments unchanged through nested Windows batch files", { skip: process.platform !== "win32" }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr (launch) & args "));
  const capture = path.join(root, "capture.js");
  const shim = path.join(root, "shim.cmd");
  const wrapper = path.join(root, "wrapper.cmd");
  const args = ["-p", "fix the login bug", 'say "hi" & echo injected', "100% %PATH% !PATH! ^ | < > (x)", 'back\\"slash', "C:\\my dir\\", ""];
  try {
    writeFileSync(capture, "process.stdout.write(JSON.stringify(process.argv.slice(2)));");
    writeFileSync(shim, `@echo off\r\n"${process.execPath}" "${capture}" %*\r\n`);
    writeFileSync(wrapper, `@echo off\r\n"${shim}" %*\r\n`);

    const launch = profileLaunchSpawnCommand({ args, command: wrapper });
    const result = spawnSync(launch.command, launch.args, {
      encoding: "utf8",
      windowsVerbatimArguments: launch.windowsVerbatimArguments
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), args);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
