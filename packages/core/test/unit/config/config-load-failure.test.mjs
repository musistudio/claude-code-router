import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

test("configuration load failures do not replace stored data", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "miwu-config-load-"));
  process.env.MIWU_INTERNAL_HOME_DIR = root;
  process.env.MIWU_INTERNAL_APP_DATA_DIR = join(root, "app-data");
  process.env.MIWU_INTERNAL_USER_DATA_DIR = join(root, "user-data");
  const { AppConfigLoadError, loadAppConfig } = await import("@miwu/core/config/config.ts");
  const { APP_CONFIG_DB_FILE } = await import("@miwu/core/config/constants.ts");
  const { loadPersistedApiKeys } = await import("@miwu/core/config/config-repository.ts");
  assert.ok(APP_CONFIG_DB_FILE.startsWith(root));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  mkdirSync(dirname(APP_CONFIG_DB_FILE), { recursive: true });
  const invalid = "invalid SQLite file".repeat(12);
  writeFileSync(APP_CONFIG_DB_FILE, invalid);
  await assert.rejects(loadAppConfig(), (error) => {
    assert.ok(error instanceof AppConfigLoadError);
    assert.ok(error.message.includes(APP_CONFIG_DB_FILE));
    assert.match(error.message, /file is not a database/i);
    assert.equal(error.cause.code, "ERR_SQLITE_ERROR");
    return true;
  });
  assert.equal(readFileSync(APP_CONFIG_DB_FILE, "utf8"), invalid);
  unlinkSync(APP_CONFIG_DB_FILE);
  const fresh = await loadAppConfig();
  assert.deepEqual(fresh.Providers, []);
  assert.equal(fresh.APIKEYS.length, 1);

  const db = new DatabaseSync(APP_CONFIG_DB_FILE);
  try {
    db.exec("DELETE FROM api_keys");
    const save = db.prepare("UPDATE app_config SET value_json = ? WHERE key = 'default'");
    const read = db.prepare("SELECT value_json FROM app_config WHERE key = 'default'");
    for (const [text, reason] of [
      ["", /Empty value/],
      ["secret-token {", /Invalid configuration JSON/],
      ["null", /JSON object/],
      ["[]", /JSON object/],
      ['{"Providers": {}}', /Providers/]
    ]) {
      save.run(text);
      await assert.rejects(loadAppConfig(), (error) => {
        assert.ok(error instanceof AppConfigLoadError);
        assert.match(error.message, reason);
        assert.doesNotMatch(error.message, /secret-token/);
        return true;
      });
      assert.equal(read.get().value_json, text);
      assert.deepEqual(await loadPersistedApiKeys(), []);
    }
    save.run(JSON.stringify({ Providers: [{ name: "restored", models: ["test"] }] }));
    assert.equal((await loadAppConfig()).Providers[0].name, "restored");
  } finally {
    db.close();
  }
});
