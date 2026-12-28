import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { once } from "node:events";
import test from "node:test";
import { launchPosixTerminal } from "@miwu/core/profiles/terminal.ts";

test("terminal passes literal arguments and environment, reports the CLI PID and removes its launcher", {
  skip: process.platform === "win32"
}, async () => {
  const literal = "a'b $HOME $(echo expanded)\nsecond line";
  let script;
  let child;
  let output = "";
  let exit;
  const pid = await launchPosixTerminal({
    command: process.execPath,
    args: ["-e", "console.log(JSON.stringify([process.pid,process.env.TEST_ENV,process.argv[1]]))", literal],
    env: { TEST_ENV: literal }
  }, async file => {
    script = file;
    child = spawn(file);
    child.stdout.on("data", chunk => { output += chunk; });
    exit = once(child, "exit");
  });
  assert.equal(pid, child.pid);
  assert.equal(existsSync(script), false);
  assert.equal((await exit)[0], 0);
  assert.deepEqual(JSON.parse(output), [pid, literal, literal]);
});

test("terminal cleans up on launch failure", async () => {
  let script;
  await assert.rejects(launchPosixTerminal({ command: "cli", args: [], env: {} }, async file => {
    script = file;
    throw new Error("unavailable");
  }), /unavailable/);
  assert.equal(existsSync(script), false);
});
