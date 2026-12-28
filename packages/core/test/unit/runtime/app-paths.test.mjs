import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { APP_STORAGE_NAME, resolveRuntimeConfigDir, resolveRuntimeDataDir } from "@miwu/core/runtime/app-paths.ts";

test("runtime config and data dirs default to the shared MIWU storage", () => {
  withRuntimePathEnv({
    appData: path.join(os.tmpdir(), "miwu-app-paths-app-data"),
    home: path.join(os.tmpdir(), "miwu-app-paths-home")
  }, () => {
    const configDir = resolveRuntimeConfigDir();
    const expectedConfigDir = process.platform === "win32"
      ? path.join(os.tmpdir(), "miwu-app-paths-app-data", APP_STORAGE_NAME)
      : path.join(os.tmpdir(), "miwu-app-paths-home", `.${APP_STORAGE_NAME}`);
    const expectedDataDir = process.platform === "win32"
      ? expectedConfigDir
      : path.join(expectedConfigDir, "app-data");

    assert.equal(configDir, expectedConfigDir);
    assert.equal(resolveRuntimeDataDir(), expectedDataDir);
  });
});

test("runtime data dir still allows explicit test and deployment overrides", () => {
  withRuntimePathEnv({
    appData: path.join(os.tmpdir(), "miwu-app-paths-override-app-data"),
    home: path.join(os.tmpdir(), "miwu-app-paths-override-home"),
    userData: path.join(os.tmpdir(), "miwu-app-paths-override-user-data")
  }, () => {
    assert.equal(resolveRuntimeDataDir(), path.join(os.tmpdir(), "miwu-app-paths-override-user-data"));
  });
});

function withRuntimePathEnv(paths, run) {
  const previous = {
    appData: process.env.MIWU_INTERNAL_APP_DATA_DIR,
    home: process.env.MIWU_INTERNAL_HOME_DIR,
    userData: process.env.MIWU_INTERNAL_USER_DATA_DIR
  };
  try {
    setOptionalEnv("MIWU_INTERNAL_APP_DATA_DIR", paths.appData);
    setOptionalEnv("MIWU_INTERNAL_HOME_DIR", paths.home);
    setOptionalEnv("MIWU_INTERNAL_USER_DATA_DIR", paths.userData);
    run();
  } finally {
    setOptionalEnv("MIWU_INTERNAL_APP_DATA_DIR", previous.appData);
    setOptionalEnv("MIWU_INTERNAL_HOME_DIR", previous.home);
    setOptionalEnv("MIWU_INTERNAL_USER_DATA_DIR", previous.userData);
  }
}

function setOptionalEnv(name, value) {
  if (value === undefined) {
    delete process.env[name];
    return;
  }
  process.env[name] = value;
}
