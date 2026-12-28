import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("Claude Science owns only its foreground daemon and isolates private launches", { skip: process.platform === "win32" }, async t => {
  const home = mkdtempSync(join(tmpdir(), "science-"));
  Object.assign(process.env, { HOME: home, MIWU_INTERNAL_HOME_DIR: home, MIWU_INTERNAL_APP_DATA_DIR: join(home, "app"),
    MIWU_INTERNAL_USER_DATA_DIR: join(home, "user") });
  const { syncScienceDaemon } = await import("@miwu/core/agents/catalog/science.ts");
  const { buildProfileLaunchPlan } = await import("@miwu/core/profiles/launch-core.ts");
  const bin = join(home, ".local", "bin", "claude-science");
  mkdirSync(join(home, ".local", "bin"), { recursive: true });
  const lock = join(home, "daemon.json");
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const file = process.env.HOME + "/daemon.json";
if (process.argv[2] === "status") console.log(fs.readFileSync(file,"utf8"));
else if (process.argv.slice(2).join(" ") === "serve --no-browser") {
  fs.writeFileSync(file, JSON.stringify({running:true,pid:process.pid,base:process.env.ANTHROPIC_BASE_URL}));
  setInterval(()=>{}, 1000);
} else process.exit(1);
`, { mode: 0o700 });
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const buf of req) body += buf;
    requests.push([req.url, req.headers.authorization, JSON.parse(body).model]);
    res.end("{}");
  });
  t.after(async () => {
    await syncScienceDaemon();
    server.close();
    rmSync(home, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const c = { root: "http://127.0.0.1:" + port, apiKey: "profile-token", model: "one", ids: ["one"] };
  writeFileSync(lock, JSON.stringify({running:true,pid:process.pid}));
  await assert.rejects(syncScienceDaemon(c, bin), /existing/);
  writeFileSync(lock, '{"running":false}');
  await syncScienceDaemon(c, bin);
  const state = JSON.parse(readFileSync(lock, "utf8"));
  assert.ok(state.pid > 1 && state.pid !== process.pid);
  await syncScienceDaemon({ ...c, apiKey: "rotated", model: "two", ids: ["two"] }, bin);
  const models = await (await fetch(state.base + "/v1/models")).json();
  assert.match(models.data[0].display_name, /two/);
  const reply = await fetch(state.base + "/v1/messages", { method: "POST", headers: { authorization: "Bearer private-login" },
    body: JSON.stringify({ model: models.data[0].id, messages: [] }) });
  assert.equal(reply.status, 200);
  assert.deepEqual(requests, [["/v1/messages", "Bearer rotated", "two"]]);
  const profile = { agent: "claude-science", id: "private", model: "one", scope: "miwu", env: { HOME: home } };
  const plan = buildProfileLaunchPlan(home, profile, "cli", [], { gateway: { host: "127.0.0.1", port }, Providers: [], APIKEY: "secret" });
  assert.equal(plan.env.HOME, plan.bridge.home);
  assert.notEqual(plan.env.HOME, home);
  assert.deepEqual(plan.args, ["serve"]);
  assert.equal(JSON.parse(readFileSync(lock, "utf8")).pid, state.pid);
  await syncScienceDaemon();
  await assert.rejects(fetch(state.base + "/v1/models"));
});
