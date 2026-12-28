import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { windowsMiwuLauncher } from "@miwu/core/profiles/launch-service.ts";

test("Windows MIWU launcher prepares CLI profiles before direct TTY dispatch", { skip: process.platform !== "win32" }, () => {
  const config = {
    profile: {
      profiles: [
        {
          agent: "claude-code",
          enabled: true,
          id: "claude-main",
          model: "provider/model",
          name: "Claude Main",
          scope: "miwu",
          surface: "cli"
        }
      ]
    }
  };
  const runtimeFile = path.join("C:\\miwu", "miwu-cli.js");
  const launcher = windowsMiwuLauncher(runtimeFile, config);

  assert.match(launcher, /if \/I "%~1"=="Claude Main" goto miwu_profile_0/);
  assert.match(launcher, /set "MIWU_CLI_PREPARE_PROFILE_ONLY=1"/);
  assert.match(launcher, /set "ELECTRON_RUN_AS_NODE=1"/);
  assert.match(launcher, /set "MIWU_CLI_DIRECT_PROFILE_DISPATCH=1"/);
  assert.match(launcher, /call ".*miwu-claude-code-wrapper-claude-main\.cmd" %\*/);

  const prepareIndex = launcher.indexOf('set "MIWU_CLI_PREPARE_PROFILE_ONLY=1"');
  const directDispatchIndex = launcher.indexOf('set "MIWU_CLI_DIRECT_PROFILE_DISPATCH=1"');
  const wrapperIndex = launcher.indexOf("miwu-claude-code-wrapper-claude-main.cmd");
  assert.equal(prepareIndex >= 0, true);
  assert.equal(directDispatchIndex > prepareIndex, true);
  assert.equal(wrapperIndex > directDispatchIndex, true);
});
