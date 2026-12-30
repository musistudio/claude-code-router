import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";

const runtime = path.resolve(".test-dist/cli/runtime/cli.js");
// Keep the original local provider configuration and stdin open. Neither
// login switches nor pin changes should require this process to restart.
const client = `#!/usr/bin/env node
const provider = process.argv.find(arg => arg.startsWith("model_providers.miwu_pool="));
if (!provider || !process.argv.includes('cli_auth_credentials_store="ephemeral"')) process.exit(1);
const url = provider.split('base_url="')[1].split('"')[0];
let requests = 0;
require("node:readline").createInterface({input:process.stdin}).on("line", async () => {
  const response = await fetch(url + "/responses", {method:"POST",headers:{
    authorization:"Bearer " + process.env.MIWU_CODEX_POOL_KEY}, body:'{"input":"test","model":"fixture"}'});
  console.log(JSON.stringify({pid:process.pid, requests:++requests, status:response.status}));
});
`;

test("account run --pool keeps the same Codex process and provider across login and node changes", {
  skip: process.platform === "win32", timeout: 20000
}, async t => {
  const dir = mkdtempSync(path.join(tmpdir(), "miwu-live-cli-"));
  const env = { HOME: dir, MIWU_INTERNAL_HOME_DIR: dir, MIWU_INTERNAL_USER_DATA_DIR: dir,
    PATH: [dir, path.dirname(process.execPath), "/usr/bin", "/bin"].join(":") };
  const old = process.env;
  process.env = env;
  t.after(() => { process.env = old; rmSync(dir, { force: true, recursive: true }); });
  const { changeProxy, proxySettings } = await import("@miwu/core/accounts/proxy.ts");
  const { home, saveFile } = await import("@miwu/core/accounts/account-home.ts");
  const { codexAuthIdentity } = await import("@miwu/core/plugins/built-ins/account-scheduler/codex-account.ts");
  writeFileSync(path.join(dir, "codex"), client, { mode: 0o700 });
  const vendor = "codex";
  const nodes = [];
  const received = [];
  for (const name of ["first", "second"]) {
    const server = createServer();
    server.on("connect", (req, socket) => {
      received.push([name, req.url, req.headers.authorization]);
      socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    nodes.push({ url: "127.0.0.1:" + server.address().port });
  }
  const change = (data, subject) => changeProxy({ vendor, revision: proxySettings().revision, ...data }, subject);
  const pool = change({ action: "proxy-save", name: "Live", nodes }).pools[0];
  const pin = (subject, index) => change({ action: "proxy-assign", nodeId: pool.nodes[index].id }, subject);
  const [a, b] = ["a", "b"].map((label, index) => {
    const id = randomUUID();
    const access_token = "fake." + Buffer.from(JSON.stringify({ sub: label })).toString("base64url") + ".fixture";
    const auth = { tokens: { access_token, account_id: label } };
    const { subject } = codexAuthIdentity(auth);
    home(id, true);
    saveFile(id, "account.json", { vendor, label, subject });
    saveFile(id, "auth.json", auth);
    pin(subject, index);
    return { id, subject };
  });
  const switchTo = account => execFileSync(process.execPath,
    [runtime, "account", "switch-auth", vendor, account.id, "--confirm"], { cwd: dir, env, timeout: 5000 });
  switchTo(a);
  const child = spawn(process.execPath, [runtime, "account", "run", vendor, "--pool"], { cwd: dir, env });
  t.after(() => { child.stdin.end(); if (child.exitCode === null) child.kill(); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function probe() {
    child.stdin.write("probe\n");
    return JSON.parse((await lines.next()).value);
  }
  const first = await probe();
  assert.equal(first.status, 503);
  switchTo(b);
  assert.deepEqual(await probe(), { ...first, requests: 2 });
  pin(b.subject, 0);
  assert.deepEqual(await probe(), { ...first, requests: 3 });
  assert.deepEqual(received, ["first", "second", "first"].map(name => [name, "chatgpt.com:443", undefined]));
  child.stdin.end();
  assert.deepEqual(await once(child, "exit"), [0, null]);
});
