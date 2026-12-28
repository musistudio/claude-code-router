import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { detectProviderImportSources, planProviderImport } from "@miwu/core/providers/import/index.ts";
import { toCoreGatewayProviders } from "@miwu/core/providers/runtime-topology.ts";

function fixture(t, name, data) {
  const dir = mkdtempSync(path.join(tmpdir(), "miwu-provider-import-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, name);
  if (data !== undefined) writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
  return file;
}

test("import sources require a nonempty local file for each manager", async t => {
  const cc = fixture(t, "cc-switch.db");
  const magpie = fixture(t, "providers.json", "");
  const detect = () => detectProviderImportSources(source => source === "cc-switch" ? cc : magpie);
  assert.deepEqual(await detect(), []);
  writeFileSync(magpie, "{}");
  assert.deepEqual(await detect(), ["magpie"]);
  writeFileSync(cc, "database");
  assert.deepEqual(await detect(), ["cc-switch", "magpie"]);
  assert.deepEqual(await detectProviderImportSources(source => source === "cc-switch" ? cc : path.dirname(magpie)), ["cc-switch"]);
});

test("CC Switch SQLite reads only provider settings and the selected Codex table", async t => {
  const file = fixture(t, "cc-switch.db");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE providers(app_type TEXT, name TEXT, settings_config TEXT, meta TEXT DEFAULT '{}')");
  const insert = db.prepare("INSERT INTO providers VALUES (?, ?, ?, ?)");
  insert.run("claude", "Relay", JSON.stringify({
    env: { ANTHROPIC_AUTH_TOKEN: "private-one", ANTHROPIC_BASE_URL: "https://relay.test/v1/messages",
      ANTHROPIC_MODEL: "opus", ANTHROPIC_DEFAULT_HAIKU_MODEL: "small", ANTHROPIC_DEFAULT_OPUS_MODEL: "opus" },
    hooks: { command: "ignore-me" }
  }), "{}");
  insert.run("codex", "relay", JSON.stringify({ auth: { OPENAI_API_KEY: "private-two" }, config: [
    'model_provider = "active"', 'model = "gpt-test"', "[model_providers.other]",
    'base_url = "https://wrong.test/v1"', "[model_providers.active]",
    'base_url = "https://right.test/v1/responses"', 'wire_api = "responses"'
  ].join("\n") }), "{}");
  insert.run("codex", "Bad TOML", JSON.stringify({ config: 'model = "private-three' }), "{}");
  insert.run("gemini", "Gemini", JSON.stringify({ env: { GOOGLE_GEMINI_BASE_URL: "https://gemini.test/v1beta",
    GEMINI_API_KEY: "private-four", GEMINI_MODEL: "flash" } }), "{}");
  insert.run("claude", "OAuth", '{"env":{}}', "{}");
  insert.run("other", "Bad JSON", "private-five", "{}");
  db.close();
  const before = readFileSync(file);
  const existing = [{ name: "Relay", models: ["existing"] }];
  const { preview, resolve } = await planProviderImport("cc-switch", existing, file);
  assert.deepEqual(preview.candidates.map(item => item.name), ["Relay 2", "relay 3", "Gemini"]);
  assert.equal(preview.skipped, 3);
  assert.doesNotMatch(JSON.stringify(preview), /private-|ignore-me|wrong.test/);
  const ids = preview.candidates.map(item => item.id);
  const [claude, codex, gemini] = resolve(ids);
  assert.equal(claude.api_base_url, "https://relay.test");
  assert.deepEqual(claude.models, ["opus", "small"]);
  assert.equal(claude.api_key, "private-one");
  assert.equal(claude.type, "anthropic_messages");
  assert.equal(codex.api_base_url, "https://right.test/v1");
  assert.equal(codex.type, "openai_responses");
  assert.equal(gemini.type, "gemini_generate_content");
  assert.doesNotMatch(JSON.stringify(resolve([ids[1]])), /private-one|private-four|ignore-me/);
  assert.throws(() => resolve([ids[0], "stale"]), /Preview again/);
  assert.throws(() => resolve([ids[0], ids[0]]), /Preview again/);
  assert.equal((await planProviderImport("cc-switch", resolve(ids), file)).preview.duplicates, 3);
  assert.deepEqual(readFileSync(file), before);
  assert.equal(existing.length, 1);
});

test("CC Switch SQL backups accept escaped, batched rows without executing statements", async t => {
  const file = fixture(t, "export.sql", [
    'INSERT INTO "providers" ("name", "app_type", "settings_config", "meta", "sort_index") VALUES ' +
    "('O''Brien', 'claude', '{\"env\":{\"ANTHROPIC_API_KEY\":\"secret-value\",\"ANTHROPIC_BASE_URL\":\"https://relay.test/v1\"}}', '{\"apiFormat\":\"openai_chat\"}', NULL)," +
    "('OpenCode', 'opencode', '{\"options\":{\"baseURL\":\"https://code.test/v1\",\"apiKey\":\"secret-value\"},\"models\":{\"a\":{}}}', '{}', 2);",
    "DROP TABLE providers;", "SELECT definitely_not_a_sqlite_function();"
  ].join("\n"));
  const { preview } = await planProviderImport("cc-switch", [], file);
  assert.equal(preview.candidates[0].name, "O'Brien");
  assert.equal(preview.candidates[0].endpoints[0].type, "openai_chat_completions");
  assert.deepEqual(preview.candidates[1].models, ["a"]);
  assert.deepEqual(preview.candidates[0].models, []);
  writeFileSync(file, 'INSERT INTO "providers" ("app_type", "settings_config") VALUES (readfile(\'secret-value\'), NULL);');
  await assert.rejects(planProviderImport("cc-switch", [], file), /Cannot read this provider file/);
});

test("legacy CC Switch cards merge model picks only within a new connection", async t => {
  const card = model => ({
    name: "Relay", settingsConfig: { env: {
      ANTHROPIC_BASE_URL: "https://relay.test/anthropic/v1",
      ANTHROPIC_AUTH_TOKEN: "private-value", ANTHROPIC_MODEL: model
    } }
  });
  const file = fixture(t, "config.json", { claude: { providers: {
    first: card("one"), second: card("two"),
    managed: { ...card("skip"), meta: { authBinding: { source: "managed_account" } } }
  } } });
  const plan = await planProviderImport("cc-switch", [], file);
  assert.equal(plan.preview.candidates.length, 1);
  assert.equal(plan.preview.skipped, 1);
  assert.deepEqual(plan.preview.candidates[0].models, ["one", "two"]);
  const existing = [{ name: "Relay", type: "anthropic", models: ["original"],
    api_base_url: "https://relay.test/anthropic", credentials: [{ api_key: "private-value" }] }];
  assert.equal((await planProviderImport("cc-switch", existing, file)).preview.duplicates, 2);
  assert.deepEqual(existing[0].models, ["original"]);
});

test("Magpie preserves endpoint-key scope, excludes disabled accounts and detects a rotated key", async t => {
  const entry = {
    name: "Lab", chat: "https://chat.test/v1", responses: "https://chat.test/v1", anthropic: "https://claude.test",
    baseAPI: "responses", key: "private-first", keyName: "First", models: ["one", "two", "one"],
    keys: [{ key: "private-second", name: "Second" }, { key: "private-third", protocol: "anthropic" },
      { key: "never-import", off: true }, { key: "never-import", protocol: "unknown" }],
    headers: { Authorization: "never-import" }
  };
  const file = fixture(t, "providers.json", { providers: [entry, { ...entry, off: true }] });
  const { preview, resolve } = await planProviderImport("magpie", [], file);
  assert.equal(preview.skipped, 1);
  assert.doesNotMatch(JSON.stringify(preview), /private-|never-import/);
  assert.deepEqual(preview.candidates.map(row => row.credentialCount), [2, 1]);
  const ids = preview.candidates.map(row => row.id);
  const imported = resolve(ids);
  assert.equal(imported[0].type, "openai_responses");
  assert.deepEqual(imported[0].models, ["one", "two"]);
  assert.equal(imported[0].credentials[1].name, "Second");
  assert.doesNotMatch(JSON.stringify(imported), /never-import/);
  assert.equal(toCoreGatewayProviders(imported[0]).length, 6);
  assert.deepEqual(toCoreGatewayProviders(imported[1]).map(p => [p.baseurl, p.apikey]), [["https://claude.test", "private-third"]]);
  assert.equal((await planProviderImport("magpie", imported, file)).preview.candidates.length, 0);
  entry.key = "private-changed";
  writeFileSync(file, JSON.stringify({ providers: [entry] }));
  const changed = await planProviderImport("magpie", [], file);
  assert.throws(() => changed.resolve(ids), /Preview again/);
});

test("unsafe URLs, password references, proxy tokens and duplicate keys never enter the preview", async t => {
  const valid = { name: "Lab", chat: "https://relay.test/v1/", key: "private-value" };
  const file = fixture(t, "providers.json", { providers: [
    valid, valid, { ...valid, key: "$API_KEY" }, { ...valid, key: "PROXY_MANAGED" },
    { ...valid, chat: "https://user:private-value@relay.test" }, { ...valid, chat: "https://relay.test/?key=private-value" },
    { ...valid, chat: "file:///tmp/test" }, { ...valid, chat: "http://localhost:3456/v1" },
    { id: "subscription", chat: "https://relay.test", login: "private-value" }
  ] });
  const { preview } = await planProviderImport("magpie", [], file);
  assert.equal(preview.candidates.length, 1);
  assert.equal(preview.skipped, 7);
  assert.equal(preview.duplicates, 1);
  assert.doesNotMatch(JSON.stringify(preview), /private-value/);
  writeFileSync(file, '{"key":private-value}');
  await assert.rejects(planProviderImport("magpie", [], file), error => !error.message.includes("private-value"));
  writeFileSync(file, '{"format":"magpie-backup"}');
  await assert.rejects(planProviderImport("magpie", [], file), /Encrypted Magpie backup/);
});
